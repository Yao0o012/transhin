import { expect, it } from 'vitest';
import { classifyFailure, retryAfter } from './failure';

it('distinguishes hard provider limits from requests that can be slowed down', () => {
  expect(classifyFailure(429, { error: { type: 'insufficient_quota', message: 'Bearer synthetic' } })).toBe('quota');
  expect(classifyFailure(429, { error: { code: 'project_spend_limit_exceeded' } })).toBe('quota');
  expect(classifyFailure(402, null)).toBe('quota');
  expect(classifyFailure(403, { code: 'Arrearage' })).toBe('quota');
  expect(classifyFailure(429, { error: { status: 'RESOURCE_EXHAUSTED' } })).toBe('rate');
  expect(classifyFailure(429, { code: 'Throttling.RateQuota' })).toBe('rate');
});

it('reserves automatic retries for timeouts and temporary outages', () => {
  expect(classifyFailure(400, { code: 'InvalidApiKey' })).toBe('auth');
  expect(classifyFailure(401, null)).toBe('auth');
  expect(classifyFailure(403, {})).toBe('auth');
  expect(classifyFailure(408, null)).toBe('network');
  expect(classifyFailure(503, null)).toBe('network');
  expect(classifyFailure(404, { error: { message: 'invalid_api_key' } })).toBe('invalid');
});

it('accepts Retry-After in seconds or HTTP-date format and ignores bad or elapsed deadlines', () => {
  const now = Date.UTC(2030, 0, 1);
  expect(retryAfter('65', now)).toBe(now + 65_000);
  expect(retryAfter('Tue, 01 Jan 2030 00:01:05 GMT', now)).toBe(now + 65_000);
  for (const value of [null, '-1', '0.1', '2 minutes', '2050-01-01', 'Mon, 31 Dec 2029 23:59:59 GMT']) {
    expect(retryAfter(value, now)).toBeUndefined();
  }
});
