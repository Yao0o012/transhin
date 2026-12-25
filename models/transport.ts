import { accessFor, normalizeBaseUrl, type QueryError } from './profile';
import type { StoredProfile } from './service';

export class ModelError extends Error {
  constructor(readonly code: QueryError) {
    super(code);
  }
}

export async function chat(
  profile: StoredProfile,
  messages: { role: 'user' | 'system'; content: string }[],
  signal?: AbortSignal,
): Promise<string> {
  const base = normalizeBaseUrl(profile.baseUrl);
  if (!base || !await chrome.permissions.contains(accessFor(base))) throw new ModelError('permission');
  const timeout = AbortSignal.timeout(25_000);
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (profile.apiKey) headers.set('Authorization', 'Bearer ' + profile.apiKey);
  const response = await fetch(base + '/chat/completions', {
    method: 'POST', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    headers,
    body: JSON.stringify({ model: profile.modelId, stream: false, messages }),
  }).catch(() => { throw new ModelError('network'); });
  if (response.status === 401 || response.status === 403) throw new ModelError('auth');
  if (!response.ok) throw new ModelError('invalid');

  const data = await response.json().catch(() => null);
  const choice = data?.choices?.[0];
  const value = choice?.message?.content;
  if (typeof value !== 'string' || !value.trim() || (profile.apiKey && value.includes(profile.apiKey))
    || (choice.finish_reason && choice.finish_reason !== 'stop')) {
    throw new ModelError('invalid');
  }
  return value.trim();
}
