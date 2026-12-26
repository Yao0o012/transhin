import { expect, test } from 'vitest';
import { estimateTokens, settleTokens } from './tokens';

const projection = { input: 25, output: 25 };

test('D30 · project both counts from the compact UTF-8 message array before sending', () => {
  // 74 bytes including the escaped newline and both message envelopes.
  expect(estimateTokens([
    { role: 'system', content: 'Rule' },
    { role: 'user', content: '好🙂\n' },
  ])).toEqual({ input: 25, output: 25 });
});

test('D30 · an absent report uses the original reply text, even for invalid translation JSON', () => {
  // 11 bytes. Trimming or quoting the output would change the estimate.
  expect(settleTokens(undefined, projection, '  好🙂  ')).toEqual({
    input: 25, output: 4, estimatedInput: 25, estimatedOutput: 4,
  });
});

test('D30 · keep a reliable field when the other field is missing or invalid, ignoring negative differences', () => {
  for (const invalid of [undefined, -1, 2.5, '9', Number.MAX_SAFE_INTEGER + 1]) {
    expect(settleTokens({ prompt_tokens: 40, completion_tokens: invalid, total_tokens: 30 }, projection, '译')).toEqual({
      input: 40, output: 1, estimatedOutput: 1,
    });
    expect(settleTokens({ prompt_tokens: invalid, completion_tokens: 10 }, projection, '译')).toEqual({
      input: 25, output: 10, estimatedInput: 25,
    });
  }
});

test('D30 · an unsafe sum cannot substitute a small total or make a partial estimate overflow', () => {
  const max = Number.MAX_SAFE_INTEGER;
  for (const report of [
    { prompt_tokens: max, completion_tokens: 1, total_tokens: 1 },
    { completion_tokens: max },
    { prompt_tokens: max },
  ]) {
    expect(settleTokens(report, projection, '译')).toEqual({
      input: 25, output: 1, estimatedInput: 25, estimatedOutput: 1,
    });
  }
  expect(settleTokens({ prompt_tokens: max - 1 }, projection, '译')).toEqual({
    input: max - 1, output: 1, estimatedOutput: 1,
  });
});

test('D31 · missing text keeps a reliable count and flags pre-send output projections only when needed', () => {
  for (const missing of [undefined, null, '', '   ', 7]) {
    expect(settleTokens({ prompt_tokens: 40 }, projection, missing)).toEqual({
      input: 40, output: 25, estimatedOutput: 25, projectedOutput: true,
    });
  }
  expect(settleTokens({ completion_tokens: 0 }, projection)).toEqual({ input: 25, output: 0, estimatedInput: 25 });
  expect(settleTokens({ total_tokens: 50 }, projection)).toEqual({ unsplit: 50 });
});
