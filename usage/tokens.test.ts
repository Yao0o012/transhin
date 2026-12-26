import { expect, test } from 'vitest';
import { reportedTokens } from './tokens';

test('D30 · a lone service total has no known input/output split', () => {
  expect(reportedTokens({ total_tokens: 50 })).toEqual({ unsplit: 50 });
});

test('D30 · infer exactly one missing field only from a consistent total', () => {
  expect(reportedTokens({ prompt_tokens: 40, total_tokens: 50 })).toEqual({ input: 40, output: 10 });
  expect(reportedTokens({ completion_tokens: 10, total_tokens: 50 })).toEqual({ input: 40, output: 10 });
  expect(reportedTokens({ prompt_tokens: 40, total_tokens: 30 })).toBeUndefined();
});

test('D30 · reject overflow and invalid counts, prefer a reliable split to a conflicting total', () => {
  expect(reportedTokens({ prompt_tokens: Number.MAX_SAFE_INTEGER, completion_tokens: 1, total_tokens: Number.MAX_SAFE_INTEGER })).toBeUndefined();
  for (const value of [-1, 2.5, '3', Number.MAX_SAFE_INTEGER + 1]) {
    expect(reportedTokens({ total_tokens: value })).toBeUndefined();
  }
  expect(reportedTokens({ prompt_tokens: 40, completion_tokens: 10, total_tokens: 1 })).toEqual({ input: 40, output: 10 });
  expect(reportedTokens({ prompt_tokens: 0, completion_tokens: 0 })).toEqual({ input: 0, output: 0 });
});
