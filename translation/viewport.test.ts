import { expect, test } from 'vitest';
import { nextReadingIndex } from './viewport';

const row = (top: number, bottom: number, left = 0, right = 100) => ({ top, bottom, left, right });

test('a visible sliver of a passage outranks one just touching an edge or outside the right edge', () => {
  expect(nextReadingIndex([
    row(-30, 0), row(100, 120), row(30, 60, 100, 150), row(-300, 0.5), row(50, 60),
  ], { height: 100, width: 100, direction: 'down' })).toBe(3);
});

test('equal distances use document order even when a retry reaches the front of the queue', () => {
  const positions = [row(310, 340), row(-230, -210)];
  const documentOrder = [2, 1];
  expect(nextReadingIndex(positions, { height: 100, width: 100, direction: 'down' },
    (a, b) => documentOrder[a]! < documentOrder[b]!)).toBe(1);
});

test('reversing scroll swaps the two-screen prefetch side without extending its outer edge', () => {
  const positions = [row(-220, -200), row(125, 135)];
  expect(nextReadingIndex(positions, { height: 100, width: 100, direction: 'down' })).toBe(1);
  expect(nextReadingIndex(positions, { height: 100, width: 100, direction: 'up' })).toBe(0);
  expect(nextReadingIndex(positions, { height: 99, width: 100, direction: 'up' })).toBe(1);
});
