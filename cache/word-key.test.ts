import { expect, test } from 'vitest';
import type { SelectionRequest } from '../selection/format';
import { selectionCacheKey } from './key';

test('D07/D09 · word equivalence follows actual account and language boundaries, independent of UI and operation id', async () => {
  const source = 'https://reader.test/story';
  const model = { id: 'reading', revision: 1, modelId: 'example', provider: 'custom' as const, baseUrl: 'https://model.test/v1' };
  const word = { id: 'operation', mode: 'word', text: 'port', wholeWord: true, language: 'en' } as const;
  const input: SelectionRequest = { operation: word, model, shared: true, target: 'Simplified Chinese', glossaryRevision: '1:3' };
  const key = (changes: Partial<SelectionRequest>, url = source) => selectionCacheKey(url, { ...input, ...changes });
  const original = await key({});
  expect(original).toMatch(/^[0-9a-f]{64}$/);
  expect(await key({ operation: { ...word, id: 'next', language: 'zh-CN' } }, 'https://reader.test:443/next')).toBe(original);
  expect(await key({ shared: false })).toBe(original);
  const keys = await Promise.all([
    original, key({}, 'http://reader.test'), key({}, 'https://reader.test:4430'), key({}, 'https://other.test'),
    key({ model: { ...model, revision: 2 } }), key({ model: { ...model, id: 'new' } }),
    key({ model: { ...model, modelId: 'other' } }), key({ model: { ...model, provider: 'openai' } }),
    key({ model: { ...model, baseUrl: 'https://notes.test' } }), key({ glossaryRevision: '1:4' }),
    key({ target: 'Traditional Chinese' }), key({ target: 'Any custom target' }),
    key({ operation: { ...word, text: 'Port' } }), key({ operation: { ...word, wholeWord: false } }),
    key({ operation: { ...word, sentence: 'port or port?', offset: 0 } }),
    key({ operation: { ...word, sentence: 'port or port?', offset: 8 } }),
    key({ operation: { ...word, sentence: 'port at noon.', offset: 0 } }),
  ]);
  expect(keys.every(Boolean)).toBe(true);
  expect(new Set(keys).size).toBe(keys.length);
});
