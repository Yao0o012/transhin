import type { SelectionRequest } from '../selection/format';
import { extensionPage } from '../extension-page';
import type { Paragraph, TranslationReply, TranslationRequest } from '../translation/protocol';
import { cacheUsage, clearCache, readTranslation, touchTranslation, writeTranslation } from './database';
import { pageCacheKey, selectionCacheKey } from './key';
import { decodePage, encodePage, type ProtectedParagraph } from './page';

export type CacheSummary = { enabled: boolean; count: number; bytes: number };

// An outstanding receipt only lives as long as this worker and its port.
// Serialize commits with settings changes to invalidate even a quick off/on.
let generation = 0;

async function enabled() {
  const { cacheEnabled } = await chrome.storage.local.get('cacheEnabled');
  return cacheEnabled !== false;
}

export async function handleCache(message: { type: string; enabled?: boolean }, sender: chrome.runtime.MessageSender) {
  if (extensionPage(sender) !== 'options') return;
  return navigator.locks.request('translation-cache', async () => {
    if (message.type === 'cache.toggle' && typeof message.enabled === 'boolean') {
      await chrome.storage.local.set({ cacheEnabled: message.enabled });
      generation++;
    } else if (message.type === 'cache.clear') {
      await clearCache();
      generation++;
    } else if (message.type !== 'cache.summary') return;
    return { enabled: await enabled(), ...await cacheUsage() };
  });
}

export async function openPageCache(
  url: string, page: { input: TranslationRequest; paragraphs: ProtectedParagraph[]; prompt?: string },
  parse: (value: string) => TranslationReply,
) {
  const original = generation;
  if (!await enabled()) return;
  const { input, paragraphs } = page;
  const prompt = page.prompt?.replaceAll('\r\n', '\n');
  const cacheable = (text: string) => !(prompt && text.replaceAll('\r\n', '\n').includes(prompt))
    && !paragraphs.some(({ id }) => text.includes(id));
  const items = await Promise.all(paragraphs.map(async (source, index) => {
    const { id, group } = source;
    const key = await pageCacheKey(url, input, index);
    if (!key || original !== generation) return;
    // A corrupt slot must be evicted without losing its healthy neighbours.
    let hit: Paragraph | undefined;
    const skip = input.manual || input.missedGroups?.includes(group ?? 1);
    const record = skip ? undefined : await readTranslation(key, text => {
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
    });
    return { id, key, record, source, hit };
  }));
  if (original !== generation) return;
  const entries = items.filter(item => item !== undefined);
  if (!entries.length) return;
  return {
    hits: entries.flatMap(({ hit }) => hit ?? []),
    current: () => original === generation,
    onHit(accepted: string[]) {
      return navigator.locks.request('translation-cache', async () => {
        if (original !== generation) return;
        for (const { id, key, record } of entries) {
          if (record && accepted.includes(id)) await touchTranslation(key, record.written);
        }
      });
    },
    write(translations: Paragraph[], accepted: string[]) {
      return navigator.locks.request('translation-cache', async () => {
        if (original !== generation) return;
        for (const { id, key, source } of entries) {
          const item = translations.find(p => p.id === id);
          if (!item || !accepted.includes(id) || !cacheable(item.text)) continue;
          const text = encodePage(source, item);
          if (text) await writeTranslation(key, text);
        }
      });
    },
  };
}

// Bind the whole result to the new operation. The selection parser validates
// it again and restores this selection's local terms and paragraph positions.
export async function openSelectionCache(
  url: string, input: SelectionRequest, parse: (value: string) => TranslationReply,
) {
  const original = generation;
  if (!await enabled()) return;
  const key = await selectionCacheKey(url, input);
  if (!key || original !== generation) return;
  const { id, mode } = input.operation;
  let hit: TranslationReply | undefined;
  const record = input.manual ? undefined : await readTranslation(key, text => {
    try {
      const reply = parse(JSON.stringify({ ...JSON.parse(text), id, mode }));
      if (!('result' in reply && 'cacheText' in reply && reply.cacheText === text)) return false;
      hit = reply;
      return true;
    } catch {
      return false;
    }
  });
  if (original !== generation) return;
  return {
    hit,
    current: () => original === generation,
    onHit() {
      return navigator.locks.request('translation-cache', async () => {
        if (record && original === generation) await touchTranslation(key, record.written);
      });
    },
    write(text: string) {
      return navigator.locks.request('translation-cache', async () => {
        if (original === generation) await writeTranslation(key, text);
      });
    },
  };
}
