import type { SelectionRequest } from '../selection/format';
import { extensionPage } from '../extension-page';
import type { Paragraph, TranslationReply, TranslationRequest } from '../translation/protocol';
import { cacheUsage, clearCache, readTranslation, touchTranslation, writeTranslation } from './database';
import { pageCacheKey, selectionCacheKey } from './key';
import { decodePage, encodePage, type ProtectedParagraph } from './page';

type CacheAction = 'enabled' | 'disabled' | 'cleared' | 'writeFailed' | 'readFailed' | 'clearFailed' | 'toggleFailed';
export type CacheSummary = {
  enabled: boolean;
  usage?: { count: number; bytes: number };
  action?: CacheAction;
};

// Notify open settings pages without broadcasting any translation data.
function changed() {
  void chrome.runtime.sendMessage({ type: 'cache.changed' }).catch(() => {});
}

let latest: CacheAction | undefined;

async function report(action: CacheAction) {
  latest = action;
  await chrome.storage.session.set({ cacheAction: action }).catch(() => {});
  changed();
}

// null distinguishes a failed read from a healthy miss. Skip that slot's
// subsequent write without discarding valid neighbours in the same batch.
async function read(key: string, valid: (text: string) => boolean, signal: AbortSignal) {
  // The database may still be opening or its result waiting for delivery,
  // neither of which can be cancelled by aborting an active transaction.
  const invalidated = Promise.withResolvers<null>();
  const cancel = () => invalidated.resolve(null);
  signal.addEventListener('abort', cancel);
  try {
    return await Promise.race([readTranslation(key, valid, signal, changed), invalidated.promise]);
  } catch {
    if (!signal.aborted) await report('readFailed');
    return null;
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

async function update(signal: AbortSignal, write: () => Promise<void>) {
  if (signal.aborted) return;
  try {
    await write();
  } catch {
    if (!signal.aborted) await report('writeFailed');
  }
}

// An outstanding receipt only lives as long as this worker and its port.
// Abort even a transaction already in progress. Settings never have to
// wait for delayed opens or queued receipt callbacks to acquire a lock.
let generation = new AbortController();

function invalidate() {
  generation.abort();
  generation = new AbortController();
}

async function enabled() {
  const { cacheEnabled } = await chrome.storage.local.get('cacheEnabled');
  return cacheEnabled !== false;
}

export async function handleCache(message: { type: string; enabled?: boolean }, sender: chrome.runtime.MessageSender) {
  if (extensionPage(sender) !== 'options') return;
  if (message.type === 'cache.toggle' && typeof message.enabled === 'boolean') {
    await navigator.locks.request('translation-cache', async () => {
      try {
        await chrome.storage.local.set({ cacheEnabled: message.enabled });
      } catch {
        return report('toggleFailed');
      }
      invalidate();
      await report(message.enabled ? 'enabled' : 'disabled');
    });
  } else if (message.type === 'cache.clear') {
    await navigator.locks.request('translation-cache', async () => {
      try {
        await clearCache();
        invalidate();
        await report('cleared');
      } catch {
        await report('clearFailed');
      }
    });
  } else if (message.type !== 'cache.summary') return;
  // Inspecting usage must never hold up a settings change. A database
  // failure leaves the switch usable, with unknown usage instead of zero.
  const usage = await cacheUsage(changed).catch(() => undefined);
  const action = latest ?? await chrome.storage.session.get<{ cacheAction?: CacheAction }>('cacheAction')
    .then(data => data.cacheAction, () => undefined);
  return { enabled: await enabled(), usage, action };
}

export async function openPageCache(
  url: string, page: { input: TranslationRequest; paragraphs: ProtectedParagraph[]; prompt?: string },
  parse: (value: string) => TranslationReply,
  onQuery: (ids: string[]) => void,
) {
  const { signal } = generation;
  if (!await enabled()) return;
  const { input, paragraphs } = page;
  const prompt = page.prompt?.replaceAll('\r\n', '\n');
  const cacheable = (text: string) => !(prompt && text.replaceAll('\r\n', '\n').includes(prompt))
    && !paragraphs.some(({ id }) => text.includes(id));
  const keys = await Promise.all(paragraphs.map((_, index) => pageCacheKey(url, input, index)));
  if (signal.aborted) return;
  const queried: string[] = [];
  const reads = paragraphs.map(async (source, index) => {
    const { id, group } = source;
    const key = keys[index];
    if (!key) return;
    // A corrupt slot must be evicted without losing its healthy neighbours.
    let hit: Paragraph | undefined;
    const skip = input.manual || input.missedGroups?.includes(group ?? 1);
    if (!skip) queried.push(id);
    const record = skip ? undefined : await read(key, text => {
      try {
        const item = decodePage(source, text);
        if (!item || !cacheable(item.text)) return false;
        const reply = parse(JSON.stringify({ translations: [item] }));
        if (!('translations' in reply)) return false;
        hit = reply.translations.find(item => item.id === id);
        return !!hit;
      } catch {
        return false;
      }
    }, signal);
    if (record === null) return;
    return { id, key, record, source, hit };
  });
  if (queried.length) onQuery(queried);
  const items = await Promise.all(reads);
  if (signal.aborted) return;
  const entries = items.filter(item => item !== undefined);
  if (!entries.length) return;
  return {
    hits: entries.flatMap(({ hit }) => hit ?? []),
    current: () => !signal.aborted,
    async onHit(accepted: string[]) {
      if (signal.aborted) return;
      for (const { id, key, record } of entries) {
        if (record && accepted.includes(id)) await update(signal, () => touchTranslation(key, record.written, signal, changed));
      }
    },
    async write(translations: Paragraph[], accepted: string[]) {
      if (signal.aborted) return;
      for (const { id, key, source } of entries) {
        const item = translations.find(p => p.id === id);
        if (!item || !accepted.includes(id) || !cacheable(item.text)) continue;
        const text = encodePage(source, item);
        if (text) await update(signal, () => writeTranslation(key, text, signal));
      }
      changed();
    },
  };
}

// Bind the whole result to the new operation. The selection parser validates
// it again and restores this selection's local terms and paragraph positions.
export async function openSelectionCache(
  url: string, input: SelectionRequest, parse: (value: string) => TranslationReply,
  onQuery: (ids: string[]) => void,
) {
  const { signal } = generation;
  if (!await enabled()) return;
  const key = await selectionCacheKey(url, input);
  if (!key || signal.aborted) return;
  const { id, mode } = input.operation;
  let hit: TranslationReply | undefined;
  if (!input.manual) onQuery([id]);
  const record = input.manual ? undefined : await read(key, text => {
    try {
      const reply = parse(JSON.stringify({ ...JSON.parse(text), id, mode }));
      if (!('result' in reply && 'cacheText' in reply && reply.cacheText === text)) return false;
      hit = reply;
      return true;
    } catch {
      return false;
    }
  }, signal);
  if (record === null || signal.aborted) return;
  return {
    hit,
    current: () => !signal.aborted,
    async onHit() {
      if (record && !signal.aborted) await update(signal, () => touchTranslation(key, record.written, signal, changed));
    },
    async write(text: string) {
      if (signal.aborted) return;
      await update(signal, () => writeTranslation(key, text, signal));
      changed();
    },
  };
}
