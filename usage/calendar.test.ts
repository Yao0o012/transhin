import { afterEach, expect, test, vi } from 'vitest';
import { usageCalendar } from './calendar';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

test.each([
  ['2028-03-12T00:00:00-05:00', '2028-03-12T03:30:00-04:00', '2028-03-13T00:00:00-04:00'],
  ['2028-11-05T00:00:00-04:00', '2028-11-05T01:30:00-05:00', '2028-11-06T00:00:00-05:00'],
])('D35 · the local day beginning %s spans a daylight-saving transition', (start, current, reset) => {
  vi.stubEnv('TZ', 'America/New_York');
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse(current));
  expect(usageCalendar()).toMatchObject({ day: Date.parse(start), resetAt: Date.parse(reset) });
  vi.setSystemTime(Date.parse(reset));
  expect(usageCalendar().day).toBe(Date.parse(reset));
});
