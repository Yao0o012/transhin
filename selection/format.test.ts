import { expect, test } from 'vitest';
import { selectionResult, type Operation } from './format';

const lookup: Operation = {
  id: 'lookup', mode: 'word', text: 'port', language: 'en', wholeWord: true,
  sentence: 'Check the port.', offset: 10,
};

test.each([
  { text: '\u2800' },
  { text: '\u115f\u3164' },
  { text: '端口', alternatives: ['\u2800'] },
])('C13/C20 · a word lookup rejects invisible primary and alternative meanings %j', value => {
  const response = JSON.stringify({ id: lookup.id, mode: lookup.mode, ...value });
  expect(selectionResult(lookup, response, '', '端口')).toBeUndefined();
});
