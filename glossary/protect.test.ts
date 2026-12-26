import { expect, test } from 'vitest';
import { protectTerms } from './protect';

function preferred(source: string, translation: string) {
  return { source, translation, target: 'Simplified Chinese' };
}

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
