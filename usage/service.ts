import { extensionPage } from '../extension-page';
import type { DocumentAddress } from '../translation/protocol';
import { send } from '../translation/reader';
import { checkTokenLimits, loadTokenLimits, type ScopeUsage, type TokenLimits } from './limits';
import { estimateTokens, type Tokens } from './tokens';

type Article = DocumentAddress & { articleId: number };
export type Usage = { page?: ScopeUsage; today: ScopeUsage; limits: TokenLimits };

type Reservation = {
  id: string;
  day: number;
  page: string;
  incognito: boolean;
  amount: number;
};

const zero: Tokens = {};

function day() {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
}

function store(incognito: boolean) {
  return incognito ? chrome.storage.session : chrome.storage.local;
}

async function daily(incognito: boolean) {
  const { usage } = await store(incognito).get<{ usage?: { day: number; tokens: Tokens } }>('usage');
  return usage?.day === day() ? usage.tokens : zero;
}

function key({ tabId, documentId, articleId }: Article) {
  return `usage:${tabId}:${documentId}:${articleId}`;
}

async function pageUsage(article: Article) {
  const name = key(article);
  const data = await chrome.storage.session.get<Record<string, Tokens>>(name);
  return data[name] ?? zero;
}

function add(current: Tokens, next: Tokens) {
  const result: Tokens = { ...current };
  for (const part of ['input', 'output', 'unsplit', 'estimatedInput', 'estimatedOutput'] as const) {
    if (next[part] !== undefined) result[part] = (result[part] ?? 0) + next[part];
  }
  if (next.projectedOutput) result.projectedOutput = true;
  return result;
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

export async function reservePageUsage(
  address: DocumentAddress, incognito: boolean, messages: Parameters<typeof estimateTokens>[0],
) {
  const { articleId } = await send(address, { type: 'status' });
  const article = { ...address, articleId };
  const { input, output } = estimateTokens(messages);
  return navigator.locks.request('usage', async () => {
    const pending = await reservations();
    const { limits, today, page } = await snapshot(incognito, pending, article);
    const limit = checkTokenLimits(limits, { page: page!, today }, input + output);
    if (limit) return { limit };
    const entry = { id: crypto.randomUUID(), day: day(), page: key(article), incognito, amount: input + output };
    await chrome.storage.session.set({
      usageReservations: [...pending, entry],
      [entry.page]: await pageUsage(article),
    });
    let finished = false;
    return async (tokens?: Tokens) => {
      if (finished) return;
      finished = true;
      await navigator.locks.request('usage', async () => {
        const all = await reservations();
        if (!all.some(item => item.id === entry.id)) return;
        const update: Record<string, unknown> = { usageReservations: all.filter(item => item.id !== entry.id) };
        if (tokens) {
          if (entry.day === day()) {
            const total = add(await daily(incognito), tokens);
            await store(incognito).set({ usage: { day: entry.day, tokens: total } });
          }
          // Leaving the article removes its session counter. Never recreate it
          // on a late response or wait for a busy renderer while holding the lock.
          const page = (await chrome.storage.session.get<Record<string, Tokens>>(entry.page))[entry.page];
          if (page) update[entry.page] = add(page, tokens);
        }
        await chrome.storage.session.set(update);
      });
    };
  });
}

export async function readUsage(sender: chrome.runtime.MessageSender, address?: DocumentAddress) {
  const view = extensionPage(sender);
  if (!view) return;
  if (view === 'options' || !address) {
    const incognito = sender.tab?.incognito ?? (await chrome.windows.getLastFocused()).incognito;
    return navigator.locks.request('usage', async () => snapshot(incognito, await reservations()));
  }
  // Every browser window has an active tab. A popup is bound to the focused one.
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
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
