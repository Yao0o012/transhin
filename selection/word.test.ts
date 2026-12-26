// B03/B04: local word boundaries and the exact sentence safe to send.
// Real selection offsets, computed visibility and HTTP payloads are exercised in Chromium.
import { parseHTML } from 'linkedom';
import { expect, test } from 'vitest';
import { singleWord, wordLookup } from './word';

function selectedWord(html: string, word: string, offset = 0) {
  const { document } = parseHTML(`<html><body>${html}</body></html>`);
  const start = document.querySelector('em')!.firstChild as Text;
  return wordLookup(word, start, offset).context;
}

test('finds the selected occurrence across inline markup, retaining only its sentence', () => {
  expect(selectedWord(
    '<p>Before. The <a>port</a> maps to <em>the po</em><b>rt</b> here. After.</p>', 'port', 4,
  )).toEqual({ sentence: 'The port maps to the port here.', offset: 21 });
});

test.each([
  '<span hidden>PRIVATE</span>',
  '<input type="password" value="PRIVATE">',
  '<button>PRIVATE</button>',
  '<b contenteditable>PRIVATE</b>',
  '<code>PRIVATE</code>',
  '<p>PRIVATE</p>',
  '<span data-transhin>PRIVATE</span>',
])('refuses a sentence crossing a protected region or another unit (%s)', barrier => {
  expect(selectedWord(`<div>The client ${barrier} opens a <em>port</em>.</div>`, 'port')).toBeUndefined();
});

test.each([
  '<p>Open the <em>port</em></p><p>now.</p>',
  '<p>The air<em>port</em> is busy.</p>',
  '<p>Open the <em>port</em>. private next sentence.</p>',
  '<p>Use the <em>port</em><code>PRIVATE</code>.</p>',
])('omits ambiguous, incomplete or unsafe word context in %s', html => {
  expect(selectedWord(html, 'port')).toBeUndefined();
});

test('normalizes indentation and line wraps without losing the word position in a second sentence', () => {
  expect(selectedWord('<p>Earlier.   The\n  client opens \n a <em>port</em>. Later.</p>', 'port'))
    .toEqual({ sentence: 'The client opens a port.', offset: 19 });
});

test('keeps prose outside the inline wrapper of a nested reading unit private', () => {
  expect(selectedWord(
    '<div>PRIVATE <span>The client opens a <em>port</em>.<p>Nested unit.</p></span></div>', 'port',
  )).toEqual({ sentence: 'The client opens a port.', offset: 19 });
});

test('direct body text can provide a complete sentence without borrowing from adjacent paragraphs', () => {
  expect(selectedWord('<p>PRIVATE</p> First sentence. Access the <em>port</em>.<p>PRIVATE</p>', 'port'))
    .toEqual({ sentence: 'Access the port.', offset: 11 });
});

test('only complete lexical words can expand to a sentence, not numbers, phrases or punctuation', () => {
  expect(['port', "can't", '城市', '8080', 'port number', 'Go!', 'one\n\ntwo'].filter(singleWord))
    .toEqual(['port', "can't", '城市']);
});
