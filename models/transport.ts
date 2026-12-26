import { classifyFailure, retryAfter } from './failure';
import { accessFor, normalizeBaseUrl, type Connection, type QueryError } from './profile';
import { usesModelStudio } from './providers';
import type { StoredProfile } from './service';

export class ModelError extends Error {
  constructor(readonly code: QueryError, readonly retryAt?: number) {
    super(code);
  }
}

type Dispatch = { signal?: AbortSignal; beforeSend?: () => Promise<void> };

async function request(profile: Connection, url: string, body?: string, dispatch: Dispatch = {}) {
  const base = normalizeBaseUrl(profile.baseUrl);
  if (!base || new URL(url).origin !== new URL(base).origin || !await chrome.permissions.contains(accessFor(base))) {
    throw new ModelError('permission');
  }
  const { signal, beforeSend } = dispatch;
  if (beforeSend) await beforeSend();
  const timeout = AbortSignal.timeout(25_000);
  const headers = new Headers();
  if (profile.apiKey) headers.set('Authorization', 'Bearer ' + profile.apiKey);
  if (body) headers.set('Content-Type', 'application/json');
  const response = await fetch(url, {
    method: body ? 'POST' : 'GET', headers, body,
    credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  }).catch(() => { throw new ModelError('network'); });
  const data = await response.json().catch(error => {
    if (response.ok && !(error instanceof SyntaxError)) throw new ModelError('network');
    return null;
  });
  if (!response.ok || data?.error) {
    const code = classifyFailure(response.status, data);
    throw new ModelError(code, retryAfter(response.headers.get('Retry-After'), Date.now()));
  }
  return data;
}

export async function listModels(connection: Connection): Promise<string[]> {
  const { baseUrl, provider, apiKey } = connection;
  const paged = usesModelStudio(provider, baseUrl);
  const timeout = AbortSignal.timeout(25_000);
  const ids = new Set<string>();
  for (let page = 1; ; page++) {
    const url = paged
      ? new URL(baseUrl).origin + `/api/v1/models?capabilities=TG&page_no=${page}&page_size=20`
      : baseUrl + '/models';
    const result = await request(connection, url, undefined, { signal: timeout });
    const entries = paged ? result?.output?.models : result?.data;
    if (!Array.isArray(entries)) throw new ModelError('invalid');
    const before = ids.size;
    for (const item of entries) {
      const id = paged ? item?.model : item?.id;
      if (typeof id === 'string' && id.trim() && (!apiKey || !id.includes(apiKey))) ids.add(id.trim());
    }
    if (!paged || ids.size === before || !(result.output.total > page * 20)) break;
  }
  return [...ids];
}

export async function chat(
  profile: StoredProfile,
  messages: { role: 'user' | 'system'; content: string }[],
  dispatch?: Dispatch,
): Promise<string> {
  const body = JSON.stringify({ model: profile.modelId, stream: false, messages });
  const data = await request(profile, profile.baseUrl + '/chat/completions', body, dispatch);
  const choice = Array.isArray(data?.choices) ? data.choices[0] : undefined;
  const value = choice?.message?.content;
  if (typeof value !== 'string' || !value.trim() || (profile.apiKey && value.includes(profile.apiKey))
    || (choice.finish_reason !== undefined && choice.finish_reason !== 'stop')) {
    throw new ModelError('invalid');
  }
  return value.trim();
}
