import { expect, test } from 'vitest';
import type { SelectionRequest } from '../selection/format';
import { selectionCacheKey } from './key';

test('D07/D09 · direct translation matches only the entire selection, its edges and effective rules', async () => {
  const url = 'https://reader.test/story';
  const model = { id: 'reading', revision: 1, modelId: 'example', provider: 'custom' as const, baseUrl: 'https://model.test/v1' };
  const operation = { id: 'first', mode: 'translation', text: 'Select this\n\nwhole passage.' } as const;
  const prompt = { id: 'manual', revision: 1 };
  const rules = { style: 'technical', shared: true, prompt } as const;
  const input: SelectionRequest = { operation, model, rules, target: 'Simplified Chinese', glossaryRevision: '1:3' };
  const key = (changes: Partial<SelectionRequest>, page = url) => selectionCacheKey(page, { ...input, ...changes });
  const original = await key({});
  expect(original).toMatch(/^[0-9a-f]{64}$/);
  expect(await key({ operation: { ...operation, id: 'second', cutStart: false } }, 'https://reader.test:443/next')).toBe(original);
  const keys = await Promise.all([
    original, key({}, 'http://reader.test'), key({}, 'https://reader.test:4430'), key({}, 'https://other.test'),
    key({ model: { ...model, revision: 2 } }), key({ model: { ...model, id: 'new' } }),
    key({ model: { ...model, modelId: 'other' } }), key({ model: { ...model, provider: 'openai' } }),
    key({ model: { ...model, baseUrl: 'https://notes.test' } }), key({ glossaryRevision: '1:4' }),
    key({ target: 'Traditional Chinese' }), key({ target: 'Any custom target' }),
    key({ operation: { ...operation, text: 'Select this whole passage.' } }),
    key({ operation: { ...operation, text: 'Select this' } }),
    key({ operation: { ...operation, cutStart: true } }), key({ operation: { ...operation, cutEnd: true } }),
    key({ rules: { ...rules, style: 'general' } }),
    key({ rules: { ...rules, prompt: { ...prompt, revision: 2 } } }),
    key({ rules: { ...rules, prompt: { ...prompt, id: 'other' } } }),
    key({ rules: { ...rules, prompt: undefined } }),
    key({ rules: { ...rules, prompt: undefined, shared: false } }),
  ]);
  expect(keys.every(Boolean)).toBe(true);
  expect(new Set(keys).size).toBe(keys.length);
});
