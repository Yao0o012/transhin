import { expect, test } from 'vitest';
import { alignTranslations } from './response';

const paragraphs = [
  { id: 'first', text: 'A short introduction.' },
  { id: 'second', text: 'Opening remarks.' },
  { id: 'third', text: 'The conclusion.' },
];

test('A09 · matches reordered translations by ID without substituting unknown IDs for omissions', () => {
  const content = JSON.stringify({ translations: [
    { id: 'third', text: '结论。' },
    { id: 'previous-task', text: '无关内容。' },
    { id: 'first', text: '简短的介绍。' },
  ] });
  expect(alignTranslations(paragraphs, content)).toEqual([
    { id: 'first', text: '简短的介绍。' },
    { id: 'third', text: '结论。' },
  ]);
});

test('A09 · discards both copies of a repeated ID even if one lacks text', () => {
  const content = JSON.stringify({ translations: [
    { id: 'second', text: '保留。' },
    { id: 'third', text: '重复。' },
    { id: 'third', text: '冲突。' },
    { id: 'first', text: '存疑。' },
    { id: 'first' },
  ] });
  expect(alignTranslations(paragraphs, content)).toEqual([{ id: 'second', text: '保留。' }]);
});

test('A09 · malformed entries and empty translations never discard another valid result', () => {
  const content = JSON.stringify({ translations: [
    null, [], false, 1, 'first', { id: 1, text: '数字。' },
    { id: 'first', text: '   \n\t' },
    { id: 'second', text: ['开场白。'] },
    { id: 'third', text: '结论。', url: 'https://wrong.test/' },
  ] });
  expect(alignTranslations(paragraphs, content)).toEqual([{ id: 'third', text: '结论。' }]);
});

test.each(['{', 'null', '[]', '{"translations":{}}', '{"translations":"bad"}'])(
  'A09 · treats invalid response %s as untranslated',
  content => expect(alignTranslations(paragraphs, content)).toEqual([]),
);

test('A09 · invisible Unicode formatting alone does not count as a translation', () => {
  const content = JSON.stringify({ translations: [
    { id: 'first', text: '\u200b\u2060\u200f' },
    { id: 'second', text: '\u200fשלום' },
  ] });
  expect(alignTranslations(paragraphs, content)).toEqual([{ id: 'second', text: '\u200fשלום' }]);
});

test('A07/A09 · restoring a marker alone cannot count as translating surrounding prose', () => {
  const input = [{ id: 'cmd', text: 'Run [[CODE_0]] now.' }];
  const content = JSON.stringify({ translations: [{ id: 'cmd', text: '[[CODE_0]]。' }] });
  expect(alignTranslations(input, content)).toEqual([]);
});
