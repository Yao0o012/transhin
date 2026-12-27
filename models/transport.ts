import { estimateTokens, reportedTokens, settleTokens, type UsageTotals } from '../usage/tokens';
import { classifyFailure, retryAfter } from './failure';
import { accessFor, normalizeBaseUrl, type Connection, type QueryError } from './profile';
import { usesModelStudio } from './providers';
import type { StoredProfile } from './service';

export const transportTimeout = 25_000;

export class ModelError extends Error {
  constructor(readonly code: QueryError, readonly retryAt?: number) {
    super(code);
  }
}

type Dispatch = {
  signal?: AbortSignal;
  beforeSend?: () => Promise<void>;
  assertAdmission?: () => void;
  sending?: () => Promise<void>;
  submitted?: () => void;
  sent?: () => Promise<void>;
  report?: (tokens: UsageTotals) => Promise<void>;
  endProjection?: () => Promise<void>;
};

type ChatMessage = { role: 'user' | 'system'; content: string };
type ChatBody = { model: string; stream: false; messages: ChatMessage[] };

function responseError(response: Response, data?: unknown) {
  const code = classifyFailure(response.status, data);
  return new ModelError(code, retryAfter(response.headers.get('Retry-After'), Date.now()));
}

// A cancelled request must return its slot and tokens even if Chrome is
// still checking host or document access. A late reply cannot resume it.
export async function awaitDispatchCheck<T>(signal: AbortSignal | undefined, check: () => Promise<T>) {
  signal?.throwIfAborted();
  if (!signal) return check();
  const cancelled = Promise.withResolvers<never>();
  const abort = () => cancelled.reject(signal.reason);
  signal.addEventListener('abort', abort, { once: true });
  try {
    return await Promise.race([check(), cancelled.promise]);
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

async function request(profile: Connection, url: string, payload?: ChatBody, dispatch: Dispatch = {}) {
  const base = normalizeBaseUrl(profile.baseUrl);
  if (!base || new URL(url).origin !== new URL(base).origin
    || !await awaitDispatchCheck(dispatch.signal, () => chrome.permissions.contains(accessFor(base)))) {
    throw new ModelError('permission');
  }
  const { signal } = dispatch;
  await dispatch.sending?.();
  signal?.throwIfAborted();
  if (dispatch.beforeSend) await awaitDispatchCheck(signal, dispatch.beforeSend);
  const body = payload && JSON.stringify(payload);
  const projection = payload && dispatch.report && estimateTokens(payload.messages);
  const headers = new Headers();
  if (profile.apiKey) headers.set('Authorization', 'Bearer ' + profile.apiKey);
  if (body) headers.set('Content-Type', 'application/json');
  signal?.throwIfAborted();
  // No await between the final admission check and handing off to fetch.
  dispatch.assertAdmission?.();
  const timeout = AbortSignal.timeout(transportTimeout);
  const transport = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const interrupted = Promise.withResolvers<never>();
  let failure = new ModelError('network');
  const abort = () => interrupted.reject(failure);
  transport.addEventListener('abort', abort, { once: true });
  const reading = fetch(url, {
    method: body ? 'POST' : 'GET', headers, body,
    credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store',
    signal: transport,
  }).then(async response => {
    if (!response.ok) failure = responseError(response);
    const data = await response.json().catch(error => {
      if (response.ok && !(error instanceof SyntaxError)) throw error;
      return null;
    });
    return { response, data };
  }).catch(() => { throw new ModelError('network'); });
  // Count the handoff to fetch, never an earlier reservation or a permission
  // check. A transient failure to refresh this view must not lose the reply.
  dispatch.submitted?.();
  void dispatch.sent?.().catch(() => {});
  let reply;
  try {
    reply = await Promise.race([reading, interrupted.promise]);
  } finally {
    transport.removeEventListener('abort', abort);
    // A submitted request may be billed even if reading the response failed.
    if (projection && dispatch.report) {
      const content = Array.isArray(reply?.data?.choices) ? reply.data.choices[0]?.message?.content : undefined;
      const report = dispatch.report;
      const tokens = settleTokens(reply?.data?.usage, projection, content);
      await report({ ...tokens, calls: 1 });
      if (!reply && transport.aborted) {
        // A body already buffered when we cancelled may finish decoding.
        // Only its reliable usage can amend this attempt, never its text.
        void reading.then(({ data }) => {
          const tokens = reportedTokens(data?.usage);
          if (tokens) return report({ ...tokens, calls: 1 });
        }).finally(dispatch.endProjection).catch(() => {});
      } else if (tokens.projectedOutput) {
        await dispatch.endProjection?.().catch(() => {});
      }
    }
  }
  const { response, data } = reply;
  if (!response.ok || data?.error) throw responseError(response, data);
  return data;
}

// A service can return a literal JSON escape inside an already decoded
// field. Compare it without rewriting any text that we show to the reader.
function echoesCredential(value: string, apiKey: string) {
  if (!apiKey) return false;
  if (value.includes(apiKey)) return true;
  // Translation content has an additional JSON envelope compared with
  // the plain sample and model IDs. Also check the displayed field.
  for (let layer = 0; layer < 2 && value.includes('\\'); layer++) {
    value = value.replace(/\\u([\da-fA-F]{4})|\\(["\\/])/g, (_, hex, literal) =>
      hex ? String.fromCharCode(parseInt(hex, 16)) : literal);
    if (value.includes(apiKey)) return true;
  }
  return false;
}

export async function listModels(connection: Connection, beforeSend?: Dispatch['beforeSend']): Promise<string[]> {
  const { baseUrl, provider, apiKey } = connection;
  const paged = usesModelStudio(provider, baseUrl);
  const timeout = AbortSignal.timeout(transportTimeout);
  const ids = new Set<string>();
  for (let page = 1; ; page++) {
    const url = paged
      ? new URL(baseUrl).origin + `/api/v1/models?capabilities=TG&page_no=${page}&page_size=20`
      : baseUrl + '/models';
    const result = await request(connection, url, undefined, { signal: timeout, beforeSend });
    const entries = paged ? result?.output?.models : result?.data;
    if (!Array.isArray(entries)) throw new ModelError('invalid');
    const before = ids.size;
    for (const item of entries) {
      const id = paged ? item?.model : item?.id;
      if (typeof id === 'string' && id.trim() && !echoesCredential(id, apiKey)) ids.add(id.trim());
    }
    if (!paged || ids.size === before || !(result.output.total > page * 20)) break;
  }
  return [...ids];
}

export async function chat(
  profile: StoredProfile,
  messages: ChatMessage[],
  dispatch?: Dispatch,
): Promise<string> {
  const body: ChatBody = { model: profile.modelId, stream: false, messages };
  const data = await request(profile, profile.baseUrl + '/chat/completions', body, dispatch);
  const choices = Array.isArray(data?.choices) ? data.choices : [];
  // Only the first answer is displayed, but a credential echo in any
  // candidate invalidates the whole response before delivery or caching.
  for (const candidate of choices) {
    const text = candidate?.message?.content;
    if (typeof text === 'string' && echoesCredential(text, profile.apiKey)) throw new ModelError('invalid');
  }
  const choice = choices[0];
  const value = choice?.message?.content;
  if (typeof value !== 'string' || !value.trim()
    || (choice.finish_reason !== undefined && choice.finish_reason !== 'stop')) {
    throw new ModelError('invalid');
  }
  return value.trim();
}
