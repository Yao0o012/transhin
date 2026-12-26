import { extensionPage } from '../extension-page';
import type { DocumentAddress } from '../translation/protocol';
import { send } from '../translation/reader';
import { usageCalendar } from './calendar';
import { checkTokenLimits, loadTokenLimits, type ScopeUsage, type TokenLimits } from './limits';
import { estimateTokens, type UsageTotals } from './tokens';

type Article = DocumentAddress & { articleId: number };
export type Usage = { page?: ScopeUsage; today: ScopeUsage; limits: TokenLimits; calendar: ReturnType<typeof usageCalendar> };

type Reservation = {
  id: string;
  day: number;
  page?: string;
  incognito: boolean;
  amount: number;
  sent?: true;
};

const zero: UsageTotals = {};

function store(incognito: boolean) {
  return incognito ? chrome.storage.session : chrome.storage.local;
}

type DailyUsage = { day: number; tokens: UsageTotals };

// Under the usage lock, keep only today's totals and aggregates needed by
// still open calls. A receipt uses its original send date, even after sleep.
async function daily(incognito: boolean, pending: Reservation[], report?: DailyUsage, replace?: UsageTotals) {
  const area = store(incognito);
  const { usage } = await area.get<{ usage?: DailyUsage & { prior?: DailyUsage[] } }>('usage');
  const calendar = usageCalendar();
  const days = new Map<number, UsageTotals>();
  if (usage) {
    days.set(usage.day, usage.tokens);
    for (const item of usage.prior ?? []) days.set(item.day, item.tokens);
  }
  if (report) days.set(report.day, add(days.get(report.day) ?? zero, report.tokens, replace));
  const tokens = days.get(calendar.day) ?? zero;
  const prior: DailyUsage[] = [];
  for (const [day, totals] of days) {
    if (day !== calendar.day && pending.some(item => item.incognito === incognito && item.day === day)) {
      prior.push({ day, tokens: totals });
    }
  }
  if (report || (usage && (usage.day !== calendar.day || prior.length !== (usage.prior?.length ?? 0)))) {
    await area.set({ usage: { day: calendar.day, tokens, ...(prior.length && { prior }) } });
  }
  return { tokens, calendar };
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
    if (!total && (part === 'estimatedInput' || part === 'estimatedOutput')) delete result[part];
    else result[part] = total;
  }
  // A total-only correction can remove a split, but zero is a real count
  // when even one other attempt still supplies both fields.
  const split = (current.splitCalls ?? Number(current.input !== undefined))
    + Number(next.input !== undefined) - Number(replace?.input !== undefined);
  if (split) result.splitCalls = split;
  else {
    delete result.splitCalls;
    delete result.input;
    delete result.output;
  }
  const projected = (current.projectedCalls ?? Number(!!current.projectedOutput))
    + Number(!!next.projectedOutput) - Number(!!replace?.projectedOutput);
  if (projected) {
    result.projectedCalls = projected;
    result.projectedOutput = true;
  } else {
    delete result.projectedCalls;
    delete result.projectedOutput;
  }
  return result;
}

export async function reportPageUsage(address: DocumentAddress, incognito: boolean) {
  const { articleId } = await send(address, { type: 'status' });
  const article = { ...address, articleId };
  return async (tokens: UsageTotals, date = usageCalendar().day) => {
    await navigator.locks.request('usage', async () => daily(incognito, await reservations(), { day: date, tokens }));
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
  const page = article && { ...await pageUsage(article), reserved: 0 };
  const { tokens, calendar } = await daily(incognito, pending);
  const today = { ...tokens, reserved: 0 };
  function include(scope: ScopeUsage, entry: Reservation) {
    scope.reserved += entry.amount;
    if (!entry.sent) return;
    scope.calls = (scope.calls ?? 0) + 1;
    if (!entry.page) scope.samples = (scope.samples ?? 0) + 1;
  }
  for (const entry of pending) {
    if (entry.incognito !== incognito) continue;
    if (calendar.day === entry.day) include(today, entry);
    if (page && entry.page === key(article)) include(page, entry);
  }
  return { page, today, limits, calendar };
}

type Allocation = {
  day: number;
  assertCurrentDay(): void;
  sent(): Promise<void>;
  report(tokens?: UsageTotals): Promise<void>;
};

class DayChanged extends Error {}

export async function withUsage(
  address: DocumentAddress | 'sample', incognito: boolean, messages: Parameters<typeof estimateTokens>[0],
  dispatch: (allocation: Allocation) => Promise<string>, waitSignal?: AbortSignal,
) {
  for (;;) {
    const allocation = await reserveUsage(address, incognito, messages, waitSignal);
    if (allocation.limit) {
      return allocation.settlement ? { settlement: allocation.settlement } : { limit: allocation.limit };
    }
    try {
      return await dispatch(allocation);
    } catch (error) {
      // No request was sent. Re-enter the lock with fresh limits and date.
      if (!(error instanceof DayChanged)) throw error;
    } finally {
      await allocation.report();
    }
  }
}

// Subscribe under the usage lock so a release cannot race the refusal.
// A daily blocker also stops counting at the next local midnight. Waking
// simply requests another eligibility check, including all page reservations.
function waitForSettlement(blockers: Reservation[], signal: AbortSignal, resetAt?: number) {
  return new Promise<void>(resolve => {
    if (signal.aborted) return resolve();
    const timer = resetAt === undefined ? undefined : setTimeout(done, resetAt - Date.now());
    function done() {
      clearTimeout(timer);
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

async function reserveUsage(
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
      const date = usage.calendar.day;
      const blockers = pending.filter(entry => entry.incognito === incognito
        && ((limit.today && entry.day === date) || (limit.page && article && entry.page === key(article))));
      const resetAt = limit.today ? usage.calendar.resetAt : undefined;
      return { limit, settlement: waitForSettlement(blockers, waitSignal, resetAt) };
    }
    const entry = { id: crypto.randomUUID(), day: usage.calendar.day, page: article && key(article), incognito, amount: input + output };
    const changes: Record<string, unknown> = { usageReservations: [...pending, entry] };
    if (article && entry.page) changes[entry.page] = await pageUsage(article);
    await chrome.storage.session.set(changes);
    let finished = false;
    // Only this allocation retains its own estimate, never the response or
    // request body. A release or a second service report cannot undo it.
    let estimate: UsageTotals | undefined;
    const settle = async (tokens?: UsageTotals) => {
      if (finished && !tokens) return;
      await navigator.locks.request('usage', async () => {
        // A correction may arrive while the estimate is being committed.
        const replace = estimate;
        if (finished && (!replace || !tokens || tokens.estimatedInput || tokens.estimatedOutput)) return;
        finished = true;
        estimate = undefined;
        const all = await reservations();
        if (!replace && !all.some(item => item.id === entry.id)) return;
        const remaining = all.filter(item => item.id !== entry.id);
        const update: Record<string, unknown> = { usageReservations: remaining };
        await daily(incognito, remaining, tokens && { day: entry.day, tokens }, replace);
        if (tokens) {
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
    return {
      day: entry.day,
      report: settle,
      sent: () => navigator.locks.request('usage', async () => {
        const all = await reservations();
        const attempt = all.find(item => item.id === entry.id);
        if (!attempt || attempt.sent) return;
        attempt.sent = true;
        await chrome.storage.session.set({ usageReservations: all });
      }),
      assertCurrentDay() {
        if (entry.day !== usageCalendar().day) throw new DayChanged();
      },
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
