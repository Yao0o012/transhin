import { extensionPage } from '../extension-page';
import type { Paragraph, TranslationRequest } from '../translation/protocol';
import { cacheUsage, clearCache, readTranslation, touchTranslation, writeTranslation } from './database';
import { pageCacheKey } from './key';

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

export async function openPageCache(url: string, input: TranslationRequest) {
  const original = generation;
  if (!await enabled()) return;
  const items = await Promise.all(input.paragraphs.map(async ({ id, group }, index) => {
    const key = await pageCacheKey(url, input, index);
    if (!key || original !== generation) return;
    const record = input.manual || input.missedGroups?.includes(group ?? 1) ? undefined : await readTranslation(key);
    return { id, key, record };
  }));
  if (original !== generation) return;
  const entries = items.filter(item => item !== undefined);
  if (!entries.length) return;
  return {
    hits: entries.flatMap(({ id, record }) => record ? [{ id, text: record.text }] : []),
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
        for (const { id, key } of entries) {
          const item = translations.find(p => p.id === id);
          if (item && accepted.includes(id)) await writeTranslation(key, item.text);
        }
      });
    },
  };
}
