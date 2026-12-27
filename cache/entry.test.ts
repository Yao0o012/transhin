import { expect, test } from 'vitest';
import { cacheEntry, cacheEvictions } from './entry';

const key = 'f'.repeat(64);
const written = 1_800_000_000_000;
const text = '私密示例。';

test('D13 · the serialized key and value fit exactly at 100 MB but not one byte beyond', () => {
  // 66 bytes for the quoted key and 95 for the value with five CJK characters.
  const entries = [{ key: 'old', used: written - 1, bytes: 99_999_839 }];
  const exact = cacheEntry(key, text, written)!;
  const larger = cacheEntry(key, text + 'a', written)!;
  expect(exact.bytes).toBe(161);
  expect(larger.bytes).toBe(162);
  expect(cacheEvictions(entries, key, exact.bytes)).toEqual([]);
  expect(cacheEvictions(entries, key, larger.bytes)).toEqual(['old']);
});

test('D13 · an equal-key replacement charges only the difference and evicts cold entries until it fits', () => {
  const entries = [
    { key: 'hot', used: 4, bytes: 99_999_500 },
    { key: 'warm', used: 3, bytes: 180 },
    { key: 'cold', used: 2, bytes: 170 },
    { key, used: 1, bytes: 150 },
  ];
  expect(cacheEvictions(entries, key, 150)).toEqual([]);
  expect(cacheEvictions(entries, key, 151)).toEqual(['cold']);
  expect(cacheEvictions(entries, key, 321)).toEqual(['cold', 'warm']);
});

test('D13 · an oversized value is rejected without displacing a usable translation', () => {
  const entries = [{ key: 'retained', used: written, bytes: 165 }];
  expect(cacheEvictions(entries, key, 100_000_001)).toBeUndefined();
});
