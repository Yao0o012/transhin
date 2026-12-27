import { expect, test } from 'vitest';
import type { TranslationRequest } from '../translation/protocol';
import { literalDigest, pageCacheKey, selectionCacheKey } from './key';

test('D07 · reuse depends on the origin, source and effective translation rules', async () => {
  const url = 'https://reader.test/article';
  const model = { id: 'a', revision: 1, modelId: 'model', provider: 'custom' as const, baseUrl: 'https://model.test/v1' };
  const prompt = { id: 'prompt', revision: 1 };
  const input: TranslationRequest = {
    model, prompt, style: 'general', glossaryRevision: '1:0', target: 'Simplified Chinese',
    paragraphs: [{ id: 'first', text: 'Keep this private.' }],
  };
  const initial = await pageCacheKey(url, input);
  // Compatibility vectors for the v0.4.0 candidate, including the order
  // of optional and mode-specific fields in each existing key.
  expect(initial).toBe('d2102e3dc88369b14f815ad18f7b9e6b9c22f99530901c15164e6afdc3e802ae');
  const lookup = { model, target: input.target, glossaryRevision: input.glossaryRevision, shared: true };
  expect(await selectionCacheKey(url, {
    ...lookup, operation: { id: 'word', mode: 'word', text: 'port', sentence: 'Open a port.', offset: 7, language: 'en', wholeWord: true },
  })).toBe('d99c19367c14e68dae2fddef5c6bd7758dd83f53a3835a5fd446f9902df23cb2');
  expect(await selectionCacheKey(url, {
    ...lookup, rules: { style: 'general', prompt }, operation: { id: 'direct', mode: 'translation', text: 'Keep this private.' },
  })).toBe('a408c71faee0ff59aa03b267edc276e5a8c1b4c91ac5fcbc45f77a4fc01bca52');
  const renamed = { model: { ...model, name: 'Renamed' }, prompt: { ...prompt, name: 'New name' } };
  expect(await pageCacheKey('https://reader.test:443/elsewhere?private', {
    ...input, ...renamed, paragraphs: [{ id: 'second', text: 'Keep this private.' }],
  })).toBe(initial);
  const alternatives: Partial<TranslationRequest>[] = [
    { target: 'Traditional Chinese' }, { target: 'Custom language' },
    { paragraphs: [{ id: 'first', text: 'Change this text.' }] },
    { style: 'technical' }, { glossaryRevision: '1:1' },
    { prompt: undefined }, { prompt: { ...prompt, revision: 2 } }, { prompt: { ...prompt, id: 'other' } },
    { model: { ...model, revision: 2 } }, { model: { ...model, id: 'new' } },
    { model: { ...model, provider: 'openai' } }, { model: { ...model, baseUrl: 'https://other.test/v1' } },
    { model: { ...model, modelId: 'other' } },
  ];
  const keys = await Promise.all([
    initial, ...alternatives.map(next => pageCacheKey(url, { ...input, ...next })),
    ...['http://reader.test', 'https://reader.test:8000', 'https://book.test'].map(next => pageCacheKey(next, input)),
  ]);
  expect(new Set(keys).size).toBe(keys.length);
});

test('D08 · commands, breaks and semantic spans belong to the whole context, excluding operation IDs', async () => {
  const paragraph = { id: 'first', text: 'Keep this private.' };
  const input: TranslationRequest = {
    model: { id: 'a', revision: 1, modelId: 'model', provider: 'custom', baseUrl: 'https://model.test/v1' },
    style: 'general', glossaryRevision: '1:0', target: 'Simplified Chinese', paragraphs: [paragraph],
  };
  const url = 'http://reader.test';
  const strong = { id: 'f0', kind: 'strong' as const, start: 0, end: 4 };
  const code = { id: 'other', text: 'Keep [[CODE_0]] private.' };
  const key = (first: TranslationRequest['paragraphs'][number], literals = ['run  --local']) =>
    pageCacheKey(url, { ...input, paragraphs: [first, { ...code, literalDigest: literalDigest(literals) }] }, 1);
  const original = await key({ ...paragraph, formats: [strong] });
  expect(original).toMatch(/^[0-9a-f]{64}$/);
  expect(await key({ ...paragraph, id: 'new', formats: [{ ...strong, id: 'new-format' }] })).toBe(original);
  const keys = await Promise.all([
    original, key(paragraph), key({ ...paragraph, breaks: [4] }), key({ ...paragraph, breaks: [5] }),
    key({ ...paragraph, formats: [{ ...strong, kind: 'em' }] }),
    key({ ...paragraph, formats: [{ ...strong, start: 5, end: 9 }] }),
    key({ ...paragraph, formats: [strong] }, ['run --local']),
  ]);
  for (const entry of keys) expect(entry).toMatch(/^[0-9a-f]{64}$/);
  expect(new Set(keys).size).toBe(keys.length);

  // Missing literal digests still disqualify the entire group.
  for (const paragraphs of [
    [paragraph, { id: 'other', text: 'Keep [[CODE_0]] private.' }],
    [{ ...paragraph, text: 'Keep [[CODE_0]] private.' }],
  ]) {
    expect(await pageCacheKey('https://reader.test', { ...input, paragraphs })).toBeUndefined();
  }
});

test('D06 · each slot matches its ordered context independently of other groups in the batch', async () => {
  const url = 'https://reader.test/ports';
  const input: TranslationRequest = {
    model: { id: 'a', revision: 1, modelId: 'model', provider: 'custom', baseUrl: 'https://model.test/v1' },
    style: 'general', glossaryRevision: '1:0', target: 'Simplified Chinese',
    paragraphs: [
      { id: 'before', text: 'Before.', group: 1 },
      { id: 'a', text: 'Check the port.', group: 2 },
      { id: 'b', text: 'It is open.', group: 2 },
      { id: 'c', text: 'It is open.', group: 2 },
    ],
  };
  const slot = await pageCacheKey(url, input, 2);
  expect(slot).toMatch(/^[a-f0-9]{64}$/);
  const group = ['Check the port.', 'It is open.', 'It is open.'];
  const key = (texts: string[], index: number) => pageCacheKey('https://reader.test/next', {
    ...input, paragraphs: texts.map((text, i) => ({ id: 'new-' + i, text })),
  }, index);
  expect(await key(group, 1)).toBe(slot);
  const others = await Promise.all([
    key(group, 2), key(['It is open.'], 0), key(['Check the shop.', 'It is open.', 'It is open.'], 1),
    key(['It is open.', 'It is open.', 'Check the port.'], 1),
    pageCacheKey('https://other.test', input, 2), pageCacheKey(url, { ...input, style: 'technical' }, 2),
  ]);
  for (const other of others) expect(other).toMatch(/^[a-f0-9]{64}$/);
  expect(new Set([slot, ...others]).size).toBe(7);
});
