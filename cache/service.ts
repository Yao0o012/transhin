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

type Lookup<T> =
  | { status: 'skipped' | 'miss' | 'failed' }
  | { status: 'hit'; value: T; written: number };

// A corrupt record is evicted and can be replaced. An unavailable database
// disqualifies only this slot from writing, leaving its neighbours intact.
async function read<T>(
  key: string, skip: boolean, decode: (text: string) => T | undefined, signal: AbortSignal,
): Promise<Lookup<T>> {
  if (skip) return { status: 'skipped' };
  const invalidated = Promise.withResolvers<Lookup<T>>();
  const cancel = () => invalidated.resolve({ status: 'failed' });
  signal.addEventListener('abort', cancel);
  function validate(text: string) {
    try {
      return decode(text);
    } catch {
      return undefined;
    }
  }
  try {
    const lookup = readTranslation(key, validate, signal, changed).then((record): Lookup<T> =>
      record ? { status: 'hit', ...record } : { status: 'miss' });
    return await Promise.race([lookup, invalidated.promise]);
  } catch {
    if (!signal.aborted) await report('readFailed');
    return { status: 'failed' };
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
    const skip = !!input.manual || !!input.missedGroups?.includes(group ?? 1);
    if (!skip) queried.push(id);
    const record = await read(key, skip, text => {
      const item = decodePage(source, text);
      if (!item || !cacheable(item.text)) return;
      const reply = parse(JSON.stringify({ translations: [item] }));
      if ('translations' in reply) return reply.translations.find(item => item.id === id);
    }, signal);
    if (record.status !== 'failed') return { id, key, record, source };
  });
  if (queried.length) onQuery(queried);
  const items = await Promise.all(reads);
  if (signal.aborted) return;
  const entries = items.filter(item => item !== undefined);
  if (!entries.length) return;
  return {
    hits: entries.flatMap(({ record }) => record.status === 'hit' ? record.value : []),
    current: () => !signal.aborted,
    async onHit(accepted: string[]) {
      if (signal.aborted) return;
      for (const { id, key, record } of entries) {
        if (record.status === 'hit' && accepted.includes(id)) await update(signal, () => touchTranslation(key, record.written, signal, changed));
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
  if (!input.manual) onQuery([id]);
  const record = await read(key, !!input.manual, text => {
    const reply = parse(JSON.stringify({ ...JSON.parse(text), id, mode }));
    if ('result' in reply && 'cacheText' in reply && reply.cacheText === text) return reply;
  }, signal);
  if (record.status === 'failed' || signal.aborted) return;
  return {
    hit: record.status === 'hit' ? record.value : undefined,
    current: () => !signal.aborted,
    async onHit() {
      if (record.status === 'hit' && !signal.aborted) await update(signal, () => touchTranslation(key, record.written, signal, changed));
    },
    async write(text: string) {
      if (signal.aborted) return;
      await update(signal, () => writeTranslation(key, text, signal));
      changed();
    },
  };
}
