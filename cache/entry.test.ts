import { expect, test } from 'vitest';
import { cacheEntry } from './entry';

const key = 'f'.repeat(64);
const written = 1_800_000_000_000;
const text = '私密示例。';

test('D13 · the serialized key and value fit exactly at 100 MB but not one byte beyond', () => {
  // 66 bytes for the quoted key and 95 for the value with five CJK characters.
  expect(cacheEntry(key, text, written, 99_999_839)?.bytes).toBe(161);
  expect(cacheEntry(key, text + 'a', written, 99_999_839)).toBeUndefined();
});
