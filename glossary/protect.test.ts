import { expect, test } from 'vitest';
import { protectParagraphs } from './protect';
import type { Term } from './entry';

function protectTerms(text: string, terms: Term[]) {
  return protectParagraphs([{ text }], terms)[0]!;
}

function preferred(source: string, translation: string) {
  return { source, translation, target: 'Simplified Chinese' };
}

test('C12 · wider group markers preserve command and term ranges even when the translation reorders them', () => {
  const command = { id: 'cmd', kind: 'code' as const, start: 4, end: 14 };
  const emphasis = { id: 'term', kind: 'strong' as const, start: 19, end: 25 };
  const [, second] = protectParagraphs([
    { text: 'Start worker worker worker worker worker worker worker worker worker worker.' },
    { text: 'Run [[CODE_0]] for worker.', formats: [command, emphasis] },
  ], [preferred('worker', '工作进程')]);
  expect(second!.text).toBe('Run [[CODE_10]] for [[CODE_11]].');
  expect(second!.formats).toEqual([{ ...command, end: 15 }, { ...emphasis, start: 20, end: 31 }]);
  expect(second!.restoreParagraph('给[[CODE_11]]用[[CODE_10]]。', [
    { ...command, start: 13, end: 24 }, { ...emphasis, start: 1, end: 12 },
  ])).toEqual({
    text: '给工作进程用[[CODE_0]]。',
    formats: [{ ...command, start: 6, end: 16 }, { ...emphasis, start: 1, end: 5 }],
  });
});

test('C09 · leftmost longest matches take precedence once per occurrence without rewriting translations', () => {
  const result = protectTerms('port number, port, port number format', [
    preferred('port', '端口'),
    preferred('number format', '数字格式'),
    preferred('port number', 'port 编号'),
  ]);
  expect(result.restore(result.text)).toBe('port 编号, 端口, port 编号 format');
});

test('C09 · Latin letters, decimal digits and underscores require boundaries only at word ends', () => {
  const result = protectTerms('port Port support portal port1 2port port_ _port éport porté port口 接口port !port?', [
    preferred('port', '端口'),
    preferred('!port', '显式'),
  ]);
  expect(result.restore(result.text)).toBe('端口 Port support portal port1 2port port_ _port éport porté 端口口 接口端口 显式?');
});

test('C10 · compare whitespace and NFC consistently but restore the matched spelling in long unbroken CJK text', () => {
  const result = protectTerms('🧭连接服务器的cafe\u0301  noir和cafe\u0301 工具。', [
    preferred('服务器', 'サーバー'),
    { source: 'café noir', translation: null, target: null },
    preferred('café 工具', '道具'),
  ]);
  expect(result.text).not.toMatch(/cafe|服务器/);
  expect(result.restore(result.text)).toBe('🧭连接サーバー的cafe\u0301  noir和道具。');
});

test('C09 · a combining mark that survives NFC does not split a Latin word', () => {
  const result = protectTerms('q\u0301port, q\u0301, port', [
    preferred('port', '端口'),
    preferred('q\u0301', '字母'),
  ]);
  expect(result.restore(result.text)).toBe('q\u0301port, 字母, 端口');
});
