import { extensionPage } from '../extension-page';
import type { DocumentAddress } from '../translation/protocol';
import { send } from '../translation/reader';
import { checkTokenLimits, loadTokenLimits, type ScopeUsage, type TokenLimits } from './limits';
import { estimateTokens, type UsageTotals } from './tokens';

type Article = DocumentAddress & { articleId: number };
export type Usage = { page?: ScopeUsage; today: ScopeUsage; limits: TokenLimits };

type Reservation = {
  id: string;
  day: number;
  page?: string;
  incognito: boolean;
  amount: number;
};

const zero: UsageTotals = {};

function day() {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
}

function store(incognito: boolean) {
  return incognito ? chrome.storage.session : chrome.storage.local;
}

async function daily(incognito: boolean) {
  const { usage } = await store(incognito).get<{ usage?: { day: number; tokens: UsageTotals } }>('usage');
  return usage?.day === day() ? usage.tokens : zero;
}

function key({ tabId, documentId, articleId }: Article) {
  return `usage:${tabId}:${documentId}:${articleId}`;
}

async function pageUsage(article: Article) {
  const name = key(article);
  const data = await chrome.storage.session.get<Record<string, UsageTotals>>(name);
  return data[name] ?? zero;
}

function add(current: UsageTotals, next: UsageTotals, replace?: UsageTotals) {
  if (replace && !current.projectedCalls) return current;
  const result: UsageTotals = { ...current };
  for (const part of ['input', 'output', 'unsplit', 'estimatedInput', 'estimatedOutput', 'calls', 'selections', 'samples'] as const) {
    if (next[part] === undefined && replace?.[part] === undefined) continue;
    const total = (result[part] ?? 0) - (replace?.[part] ?? 0) + (next[part] ?? 0);
    if (!total && next[part] === undefined) delete result[part];
    else result[part] = total;
  }
  // Retire the warning only after the last projected reply was corrected.
  if (next.projectedOutput) {
    result.projectedCalls = (result.projectedCalls ?? 0) + 1;
    result.projectedOutput = true;
  }
  if (replace?.projectedOutput && result.projectedCalls && !--result.projectedCalls) {
    delete result.projectedCalls;
    delete result.projectedOutput;
  }
  return result;
}

function reportDailyUsage(incognito: boolean, tokens: UsageTotals) {
  return navigator.locks.request('usage', async () => {
    const total = add(await daily(incognito), tokens);
    await store(incognito).set({ usage: { day: day(), tokens: total } });
  });
}

export async function reportPageUsage(address: DocumentAddress, incognito: boolean) {
  const { articleId } = await send(address, { type: 'status' });
  const article = { ...address, articleId };
  return async (tokens: UsageTotals) => {
    await reportDailyUsage(incognito, tokens);
    // A suspended renderer must not hold the lock for all windows.
    const active = await send(address, { type: 'status' }).catch(() => undefined);
    if (active?.articleId !== articleId) return;
    await navigator.locks.request('usage', async () => {
      await chrome.storage.session.set({ [key(article)]: add(await pageUsage(article), tokens) });
    });
  };
}

async function reservations() {
  const { usageReservations } = await chrome.storage.session.get<{ usageReservations?: Reservation[] }>('usageReservations');
  return usageReservations ?? [];
}

async function snapshot(incognito: boolean, pending: Reservation[], article?: Article): Promise<Usage> {
  const limits = await loadTokenLimits();
  const today = { ...await daily(incognito), reserved: 0 };
  const page = article && { ...await pageUsage(article), reserved: 0 };
  const date = day();
  for (const entry of pending) {
    if (entry.incognito !== incognito) continue;
    if (date === entry.day) today.reserved += entry.amount;
    if (page && entry.page === key(article)) page.reserved += entry.amount;
  }
  return { page, today, limits };
}

// Subscribe under the usage lock so a release cannot race the refusal.
// Wake only for a reservation that contributed to this page or day's shortfall.
function waitForSettlement(blockers: Reservation[], signal: AbortSignal) {
  return new Promise<void>(resolve => {
    if (signal.aborted) return resolve();
    function done() {
      chrome.storage.session.onChanged.removeListener(changed);
      signal.removeEventListener('abort', done);
      resolve();
    }
    function changed({ usageReservations }: Record<string, chrome.storage.StorageChange>) {
      if (!usageReservations) return;
      const before: Reservation[] = Array.isArray(usageReservations.oldValue) ? usageReservations.oldValue : [];
      const after: Reservation[] = Array.isArray(usageReservations.newValue) ? usageReservations.newValue : [];
      if (blockers.some(({ id }) => before.some(item => item.id === id) && !after.some(item => item.id === id))) done();
    }
    chrome.storage.session.onChanged.addListener(changed);
    signal.addEventListener('abort', done, { once: true });
  });
}

export async function reserveUsage(
  address: DocumentAddress | 'sample', incognito: boolean, messages: Parameters<typeof estimateTokens>[0],
  waitSignal?: AbortSignal,
) {
  const article = address === 'sample' ? undefined
    : { ...address, articleId: (await send(address, { type: 'status' })).articleId };
  const { input, output } = estimateTokens(messages);
  return navigator.locks.request('usage', async () => {
    const pending = await reservations();
    const usage = await snapshot(incognito, pending, article);
    const limit = checkTokenLimits(usage.limits, usage, input + output);
    if (limit) {
      if (!limit.temporary || !waitSignal) return { limit };
      const date = day();
      const blockers = pending.filter(entry => entry.incognito === incognito
        && ((limit.today && entry.day === date) || (limit.page && article && entry.page === key(article))));
      return { limit, settlement: waitForSettlement(blockers, waitSignal) };
    }
    const entry = { id: crypto.randomUUID(), day: day(), page: article && key(article), incognito, amount: input + output };
    const changes: Record<string, unknown> = { usageReservations: [...pending, entry] };
    if (article && entry.page) changes[entry.page] = await pageUsage(article);
    await chrome.storage.session.set(changes);
    let finished = false;
    // Only this allocation retains its own estimate, never the response or
    // request body. A release or a second service report cannot undo it.
    let estimate: UsageTotals | undefined;
    return async (tokens?: UsageTotals) => {
      const replace = estimate;
      if (finished && (!replace || !tokens || tokens.estimatedInput || tokens.estimatedOutput)) return;
      finished = true;
      estimate = undefined;
      await navigator.locks.request('usage', async () => {
        const all = await reservations();
        if (!replace && !all.some(item => item.id === entry.id)) return;
        const update: Record<string, unknown> = { usageReservations: all.filter(item => item.id !== entry.id) };
        if (tokens) {
          if (entry.day === day()) {
            const total = add(await daily(incognito), tokens, replace);
            await store(incognito).set({ usage: { day: entry.day, tokens: total } });
          }
          // Leaving the article removes its session counter. Never recreate it
          // on a late response or wait for a busy renderer while holding the lock.
          if (entry.page) {
            const page = (await chrome.storage.session.get<Record<string, UsageTotals>>(entry.page))[entry.page];
            if (page) update[entry.page] = add(page, tokens, replace);
          }
        }
        await chrome.storage.session.set(update);
        if (tokens?.projectedOutput) estimate = tokens;
      });
    };
  });
}

export async function readUsage(sender: chrome.runtime.MessageSender, address?: DocumentAddress, windowId?: number) {
  const view = extensionPage(sender);
  if (!view) return;
  if (view === 'options' || !address) {
    const incognito = sender.tab?.incognito ?? (await chrome.windows.getLastFocused()).incognito;
    return navigator.locks.request('usage', async () => snapshot(incognito, await reservations()));
  }
  // The trusted popup reads its own Chrome window. The last focused
  // window may belong to a different article or browsing mode.
  if (sender.tab || windowId === undefined || !Number.isSafeInteger(windowId) || windowId < 0) return;
  const [tab] = await chrome.tabs.query({ active: true, windowId });
  if (!tab || tab.id !== address.tabId) return;
  const active = await send(address, { type: 'status' });
  const article = active && { ...address, articleId: active.articleId };
  return navigator.locks.request('usage', async () => snapshot(tab.incognito, await reservations(), article));
}

export function leaveArticle(article: Article) {
  return navigator.locks.request('usage', () => chrome.storage.session.remove(key(article)));
}

export function closeTab(tabId: number) {
  // Chrome may tear down a document before its pagehide message is delivered.
  return navigator.locks.request('usage', async () => {
    const prefix = `usage:${tabId}:`;
    const keys = (await chrome.storage.session.getKeys()).filter(name => name.startsWith(prefix));
    if (keys.length) await chrome.storage.session.remove(keys);
  });
}
