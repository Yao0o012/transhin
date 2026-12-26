import type { QueryError } from './profile';

const hardLimits = new Set([
  'insufficient_quota', 'insufficient_balance', 'arrearage', 'credit_balance_exhausted',
  'organization_spend_limit_exceeded', 'project_spend_limit_exceeded',
  'api_key_spend_limit_exceeded', 'organization_usage_limit_exceeded',
]);

// Only interpret structured error codes. A service's free-form message can echo the API key.
export function classifyFailure(status: number, body: unknown): QueryError {
  const data = body as { code?: unknown; error?: { code?: unknown; type?: unknown; status?: unknown } } | null;
  const codes = [data?.code, data?.error?.code, data?.error?.type, data?.error?.status]
    .flatMap(code => typeof code === 'string' ? [code.toLowerCase()] : []);
  if (status === 402 || codes.some(code => hardLimits.has(code))) return 'quota';
  if (status === 401 || status === 403 || codes.some(code => /^invalid_?api_?key$/.test(code))) return 'auth';
  if (status === 429) return 'rate';
  if (status === 408 || [500, 502, 503, 504, 529].includes(status)) return 'network';
  return 'invalid';
}

export const maxAutomaticRetries = 2;

export function validRetryCount(retries: number) {
  return Number.isInteger(retries) && retries >= 0 && retries <= maxAutomaticRetries;
}

export function backoff(code: 'network' | 'rate', retries: number) {
  return (code === 'rate' ? 1000 : 500) * 2 ** retries;
}

// Return an absolute deadline so time spent passing a reply between contexts is counted once.
export function retryAfter(value: string | null, now: number) {
  if (!value) return;
  const seconds = /^\d+$/.test(value);
  if (!seconds && !/^[A-Za-z]{3,9},? .+ \d{2}:\d{2}:\d{2} (GMT|\d{4})$/.test(value)) return;
  const deadline = seconds ? now + Number(value) * 1000 : Date.parse(value);
  if (Number.isSafeInteger(deadline) && deadline > now) return deadline;
}
