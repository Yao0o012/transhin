import { expect, test } from 'vitest';
import { checkTokenLimits, defaultTokenLimits } from './limits';

test('D33 · page and daily balances include unsplit usage and outstanding reservations before allowing an exact fit', () => {
  const usage = {
    page: { input: 32, output: 18, unsplit: 7, reserved: 13 },
    today: { input: 500, output: 150, unsplit: 50, reserved: 100 },
  };
  const limits = { ...defaultTokenLimits, pageTokenLimit: 100, dailyTokenLimit: 830 };
  expect(checkTokenLimits(limits, usage, 30)).toBeUndefined();
  expect(checkTokenLimits({ ...limits, pageTokenLimit: 99 }, usage, 30))
    .toEqual({ page: true, today: false, required: 30, temporary: true });
  expect(checkTokenLimits({ ...limits, dailyTokenLimit: 829 }, usage, 30))
    .toEqual({ page: false, today: true, required: 30, temporary: true });
  expect(checkTokenLimits(limits, usage, 31)).toEqual({ page: true, today: true, required: 31, temporary: true });
});

test('D32 · a disabled limit leaves the other limit in force, including when usage already exceeds the cap', () => {
  const usage = { page: { unsplit: 51_000, reserved: 0 }, today: { input: 200_000, reserved: 0 } };
  expect(checkTokenLimits({ ...defaultTokenLimits, limitDay: false }, usage, 3))
    .toEqual({ page: true, today: false, required: 3 });
  expect(checkTokenLimits({ ...defaultTokenLimits, limitPage: false }, usage, 3))
    .toEqual({ page: false, today: true, required: 3 });
  expect(checkTokenLimits({ ...defaultTokenLimits, limitPage: false, limitDay: false }, usage, 3)).toBeUndefined();
});

test('D34/D37 · a sample has no article and checks only the remaining daily balance', () => {
  const limits = { ...defaultTokenLimits, pageTokenLimit: 1, dailyTokenLimit: 100 };
  const usage = { today: { unsplit: 40, reserved: 30 } };
  expect(checkTokenLimits(limits, usage, 30)).toBeUndefined();
  expect(checkTokenLimits(limits, usage, 31)).toEqual({ page: false, today: true, required: 31, temporary: true });
});

test('D34 · only pending reservations can temporarily block a request that otherwise fits both limits', () => {
  const limits = { ...defaultTokenLimits, pageTokenLimit: 1500, dailyTokenLimit: 10_000 };
  const usage = { page: { reserved: 0 }, today: { input: 7000, reserved: 2000 } };
  expect(checkTokenLimits(limits, usage, 1500))
    .toEqual({ page: false, today: true, required: 1500, temporary: true });
  // Waiting cannot fix even one settled shortfall.
  expect(checkTokenLimits({ ...limits, pageTokenLimit: 1499 }, usage, 1500))
    .toEqual({ page: true, today: true, required: 1500 });
});
