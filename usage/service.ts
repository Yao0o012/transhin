import { extensionPage } from '../extension-page';
import type { DocumentAddress } from '../translation/protocol';
import { send } from '../translation/reader';
import type { UsageTotals } from './tokens';

type Article = DocumentAddress & { articleId: number };
export type Usage = { page?: UsageTotals; today: UsageTotals };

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

function add(current: UsageTotals, next: UsageTotals) {
  const result: UsageTotals = { ...current };
  for (const part of ['input', 'output', 'unsplit', 'estimatedInput', 'estimatedOutput', 'calls', 'selections', 'samples'] as const) {
    if (next[part] !== undefined) result[part] = (result[part] ?? 0) + next[part];
  }
  if (next.projectedOutput) result.projectedOutput = true;
  return result;
}

export function reportDailyUsage(incognito: boolean, tokens: UsageTotals) {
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

export async function readUsage(sender: chrome.runtime.MessageSender, address?: DocumentAddress) {
  const view = extensionPage(sender);
  if (!view) return;
  if (view === 'options' || !address) {
    const incognito = sender.tab?.incognito ?? (await chrome.windows.getLastFocused()).incognito;
    return { today: await daily(incognito) };
  }
  // Every browser window has an active tab. A popup is bound to the focused one.
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab || tab.id !== address.tabId) return;
  const active = await send(address, { type: 'status' });
  return navigator.locks.request('usage', async (): Promise<Usage> => {
    const today = await daily(tab.incognito);
    if (!active) return { today };
    return { page: await pageUsage({ ...address, articleId: active.articleId }), today };
  });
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
