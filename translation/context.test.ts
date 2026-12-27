import { parseHTML } from 'linkedom';
import { afterEach, expect, test, vi } from 'vitest';
import { readingBatch } from './context';
import { defaultBatchLimits } from './batch';
import { readDocument } from './document';

afterEach(() => vi.unstubAllGlobals());

function select(html: string, order: number[], limits = defaultBatchLimits, maxGroups?: number) {
  const { document, Node, HTMLElement } = parseHTML('<html><body>' + html + '</body></html>');
  vi.stubGlobal('document', document);
  vi.stubGlobal('Node', Node);
  vi.stubGlobal('HTMLElement', HTMLElement);
  return readingBatch(readDocument(document), order, () => true, () => true, limits, undefined, maxGroups)
    .map(items => items.map(item => item.text));
}

const six = '<p>A</p><p>B</p><p>C</p><p>D</p><p>E</p><p>F</p>';

test('D16 · pick complete groups in priority order and send in reading order, including upwards', () => {
  expect(select(six, [5, 4, 3, 2, 1, 0])).toEqual([['A', 'B', 'C'], ['D', 'E', 'F']]);
  expect(select(six, [5, 4, 3, 2, 1, 0], { batchParagraphs: 5, batchCodePoints: 2000 }))
    .toEqual([['D', 'E', 'F']]);
  expect(select(six, [0, 1, 2, 3, 4, 5], { batchParagraphs: 10, batchCodePoints: 5 }))
    .toEqual([['A', 'B', 'C']]);
});

test('D18 · a missing position or the end of a priority range stops the entire batch', () => {
  expect(select(six, [0, 1, 2, 4, 5])).toEqual([['A', 'B', 'C']]);
  expect(select(six, [0, 1, 2, 3])).toEqual([['A', 'B', 'C'], ['D']]);
  expect(select(six.replace('<p>D', '<pre>SKIP</pre><p>D'), [0, 1, 2, 3, 4, 5])).toEqual([['A', 'B', 'C']]);
});

test('D33 · shrinking an upward batch keeps the closest whole groups in reading order', () => {
  const html = six + '<p>G</p><p>H</p>';
  const order = [7, 6, 5, 4, 3, 2, 1, 0];
  expect(select(html, order, defaultBatchLimits, 2)).toEqual([['C', 'D', 'E'], ['F', 'G', 'H']]);
  expect(select(html, order, defaultBatchLimits, 1)).toEqual([['F', 'G', 'H']]);
});
