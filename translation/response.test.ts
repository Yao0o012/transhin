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

test('C20 · invisible fillers and braille blanks cannot supply missing prose in a group', () => {
  const content = JSON.stringify({ translations: [
    { id: 'third', text: '\u200fשלום' },
    { id: 'second', text: '\u2800' },
    { id: 'first', text: '\u115f\u1160\u3164\uffa0' },
  ] });
  expect(alignTranslations(paragraphs, content)).toEqual([{ id: 'third', text: '\u200fשלום' }]);
});

test('A07/A09 · restoring a marker alone cannot count as translating surrounding prose', () => {
  const input = [{ id: 'cmd', text: 'Run [[CODE_0]] now.' }];
  const content = JSON.stringify({ translations: [{ id: 'cmd', text: '[[CODE_0]]。' }] });
  expect(alignTranslations(input, content)).toEqual([]);
});

test('C12/C20 · only the paragraph with missing, duplicated, forged or borrowed markers fails before format fallback', () => {
  const input = [
    { id: 'a', text: 'Start [[CODE_0]] with [[CODE_1]].' },
    { id: 'b', text: 'Restart [[CODE_2]] with [[CODE_3]].' },
  ];
  const valid = { id: 'a', text: '通过 [[CODE_1]] 启动 [[CODE_0]]。' };
  for (const text of [
    '只剩 [[CODE_2]]。',
    '重复 [[CODE_2]][[CODE_2]][[CODE_3]]。',
    '多出 [[CODE_2]][[CODE_3]][[CODE_99]]。',
    '借用 [[CODE_0]][[CODE_3]]。',
    '伪造 [[CODE_2]][[CODE_3]][[CODE_ESC]]。',
    '伪造 [[CODE_2]][[CODE_3]][[CODE_UNKNOWN]]。',
    '[[CODE_2]]，[[CODE_3]]。',
  ]) {
    const content = JSON.stringify({ translations: [{ id: 'b', text, formats: [] }, valid] });
    expect(alignTranslations(input, content), text).toEqual([valid]);
  }
});

test('C28 · malformed format ranges cannot split characters or protected literals in a trusted result', () => {
  const source = {
    id: 'warning', text: 'Read now [[CODE_0]]',
    formats: [
      { id: 'bold', kind: 'strong' as const, start: 0, end: 4 },
      { id: 'key', kind: 'kbd' as const, start: 9, end: 19 },
    ],
  };
  const text = '🚀e\u0301阅读 [[CODE_0]]';
  const bold = { id: 'bold', start: 0, end: 6 };
  const key = { id: 'key', start: 7, end: 17 };
  const align = (formats: unknown) => alignTranslations([source], JSON.stringify({
    translations: [{ id: 'warning', text, formats }],
  }));
  expect(align([key, bold])).toEqual([{
    id: 'warning', text, formats: [{ ...bold, kind: 'strong' }, { ...key, kind: 'kbd' }],
  }]);
  for (const formats of [
    [{ ...bold, start: 0.5 }, key],
    [{ ...bold, start: '0' }, key],
    [{ ...bold, start: -1 }, key],
    [{ ...bold, start: 6 }, key],
    [{ ...bold, start: 7 }, key],
    [bold, { ...key, end: 18 }],
    [{ ...bold, start: 1 }, key],
    [{ ...bold, end: 3 }, key],
    [bold, { ...key, start: 8 }],
    [{ ...bold, end: 12 }, key],
    [bold, { ...key, start: 4, end: 6 }],
    [{ ...bold, href: 'https://wrong.test' }, key],
    [{ ...bold, kind: 'img' }, key],
    [bold, { ...key, id: 'unrelated' }],
    [bold, bold],
    [bold],
    [bold, key, key],
    [bold, null],
    true,
    undefined,
  ]) {
    expect(align(formats), JSON.stringify(formats)).toEqual([{ id: 'warning', text }]);
  }
});

test('C28 · translated spans can reorder siblings without crossing or inventing nesting', () => {
  const source = {
    id: 'steps', text: 'One two',
    formats: [
      { id: 'a', kind: 'em' as const, start: 0, end: 3 },
      { id: 'b', kind: 's' as const, start: 4, end: 7 },
    ],
  };
  const text = '第二步第一步';
  const a = { id: 'a', start: 3, end: 6 };
  const b = { id: 'b', start: 0, end: 3 };
  const align = (formats: unknown) => alignTranslations([source], JSON.stringify({
    translations: [{ id: 'steps', text, formats }],
  }));
  expect(align([b, a])).toEqual([{
    id: 'steps', text, formats: [{ ...a, kind: 'em' }, { ...b, kind: 's' }],
  }]);
  for (const formats of [
    [a, { ...b, end: 4 }],
    [a, { ...b, end: 6 }],
    [a, { ...b, start: 3, end: 6 }],
  ]) {
    expect(align(formats)).toEqual([{ id: 'steps', text }]);
  }
});

test('C28 · a valid link id cannot turn model-written addresses or markup into clickable labels', () => {
  const source = {
    id: 'guide', text: 'Read the guide.',
    formats: [{ id: 'reference', kind: 'a' as const, start: 9, end: 14 }],
  };
  for (const label of ['https://wrong.test/', '[指南](https://wrong.test/)', '<a href="/wrong">指南</a>']) {
    const text = '阅读' + label;
    const content = JSON.stringify({ translations: [{
      id: 'guide', text, formats: [{ id: 'reference', start: 2, end: text.length }],
    }] });
    expect(alignTranslations([source], content)).toEqual([{ id: 'guide', text }]);
  }
});

test('C28 · moving a protected term to another link keeps the words but discards the untrustworthy formatting', () => {
  const source = {
    id: 'links', text: 'See [[CODE_0]] and [[CODE_1]].',
    formats: [
      { id: 'first', kind: 'a' as const, start: 4, end: 14 },
      { id: 'second', kind: 'a' as const, start: 19, end: 29 },
    ],
  };
  const text = '查看[[CODE_1]]和[[CODE_0]]。';
  const content = JSON.stringify({ translations: [{
    id: 'links', text,
    formats: [{ id: 'first', start: 2, end: 12 }, { id: 'second', start: 13, end: 23 }],
  }] });
  expect(alignTranslations([source], content)).toEqual([{ id: 'links', text }]);
});

test('D23 · an unfinished marker name cannot stand in for prose or trail a valid translation', () => {
  const batch = [
    { id: 'a', group: 1, text: 'Run [[CODE_0]].' },
    { id: 'b', group: 1, text: 'Then stop.' },
    { id: 'c', group: 1, text: 'Confirm.' },
    { id: 'd', group: 2, text: 'Start [[CODE_1]].' },
  ];
  const stop = { id: 'b', text: '接下来停止。' };
  const confirm = { id: 'c', text: '确认。' };
  const content = JSON.stringify({ translations: [
    { id: 'd', text: '启动 [[CODE_1]]，[[CODE' },
    confirm, stop,
    { id: 'a', text: '[[CODE_0]] [[CODE' },
  ] });
  expect(alignTranslations(batch, content)).toEqual([stop, confirm]);
});
