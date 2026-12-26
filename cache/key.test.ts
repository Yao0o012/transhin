import { expect, test } from 'vitest';
import type { TranslationRequest } from '../translation/protocol';
import { pageCacheKey } from './key';

test('D07 · reuse depends on the origin, source and effective translation rules', async () => {
  const url = 'https://reader.test/article';
  const model = { id: 'a', revision: 1, modelId: 'model', provider: 'custom' as const, baseUrl: 'https://model.test/v1' };
  const prompt = { id: 'prompt', revision: 1 };
  const input: TranslationRequest = {
    model, prompt, style: 'general', glossaryRevision: '1:0', target: 'Simplified Chinese',
    paragraphs: [{ id: 'first', text: 'Keep this private.' }],
  };
  const initial = await pageCacheKey(url, input);
  expect(initial).toMatch(/^[a-f0-9]{64}$/);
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

test('unsupported inputs never fall back to matching the bare text of one paragraph', async () => {
  const paragraph = { id: 'first', text: 'Keep this private.' };
  const input: TranslationRequest = {
    model: { id: 'a', revision: 1, modelId: 'model', provider: 'custom', baseUrl: 'https://model.test/v1' },
    style: 'general', glossaryRevision: '1:0', target: 'Simplified Chinese', paragraphs: [paragraph],
  };
  const complex: TranslationRequest['paragraphs'][] = [
    [paragraph, { ...paragraph, id: 'other' }],
    [{ ...paragraph, formats: [{ id: 'f0', kind: 'em', start: 0, end: 4 }] }],
    [{ ...paragraph, breaks: [4] }],
    [{ ...paragraph, text: 'Keep [[CODE_0]] private.' }],
  ];
  for (const paragraphs of complex) {
    expect(await pageCacheKey('https://reader.test', { ...input, paragraphs })).toBeUndefined();
  }
});
