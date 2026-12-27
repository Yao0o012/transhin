import type { Provider } from './providers';

export type Draft = {
  id?: string;
  name: string;
  provider: Provider;
  baseUrl: string;
  modelId: string;
  apiKey: string;
};

export type ModelRef = Pick<Required<Draft>, 'id' | 'baseUrl' | 'provider' | 'modelId'> & { revision: number };
export type Profile = ModelRef & { name: string; hasKey: boolean };

export function modelRef({ id, baseUrl, provider, modelId, revision }: ModelRef): ModelRef {
  return { id, baseUrl, provider, modelId, revision };
}

export function sameModel(a: ModelRef, b: ModelRef) {
  return a.id === b.id && a.revision === b.revision && a.provider === b.provider
    && a.baseUrl === b.baseUrl && a.modelId === b.modelId;
}
export type Catalog = { profiles: Profile[]; defaultId?: string };

export function isLoopback({ hostname }: URL) {
  return hostname === 'localhost' || hostname === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(hostname);
}

export function normalizeBaseUrl(raw: string) {
  const text = raw.trim();
  if (!/^https?:\/\/[^/]/i.test(text) || /[\\?#\s]/.test(text)) return;
  try {
    const url = new URL(text);
    if (url.username || url.password || url.hostname.includes('*')) return;
    if (url.protocol === 'http:' && !isLoopback(url)) return;
    return url.href.replace(/\/+$/, '');
  } catch {
    return;
  }
}

export type ModelRequest =
  | { type: 'model.read' }
  | { type: 'model.default' | 'model.delete'; id: string }
  | { type: 'model.save'; draft: Draft };

export async function requestCatalog(message: ModelRequest): Promise<Catalog | undefined> {
  return chrome.runtime.sendMessage(message).catch(() => undefined);
}

export type QueryError = 'permission' | 'network' | 'invalid' | 'auth' | 'quota' | 'rate' | 'changed';
export type ProbeResult = { text: string } | { error: QueryError | 'dailyLimit' | 'usageStorage' };
export type Connection = Pick<Draft, 'id' | 'provider' | 'baseUrl' | 'apiKey'>;
export type ListResult = { ids: string[] } | { error: QueryError };

export function accessFor(baseUrl: string) {
  return { origins: [new URL(baseUrl).origin + '/*'] };
}

// Chrome grants access across ports but onRemoved can include the
// original port, even when the user revoked the entire host.
export function accessRemoved(baseUrl: string, origins: string[]) {
  const { protocol, hostname } = new URL(baseUrl);
  return origins.some(origin => origin === '<all_urls>' || origin === '*://*/*'
    || origin === protocol + '//*/*' || origin.replace(/:\d+\/\*$/, '/*') === protocol + '//' + hostname + '/*');
}

export async function requestAccess(baseUrl: string) {
  if (!normalizeBaseUrl(baseUrl)) return false;
  return chrome.permissions.request(accessFor(baseUrl)).catch(() => false);
}

export async function testTranslation(profile: Profile, signal: AbortSignal, onWait: (queued: boolean) => void): Promise<ProbeResult> {
  if (!(await requestAccess(profile.baseUrl))) return { error: 'permission' };
  if (signal.aborted) return { error: 'network' };
  return new Promise(resolve => {
    const port = chrome.runtime.connect({ name: 'model.test' });
    function finish(reply: ProbeResult) {
      signal.removeEventListener('abort', cancel);
      port.disconnect();
      resolve(reply);
    }
    function cancel() {
      finish({ error: 'network' });
    }
    port.onMessage.addListener((reply: ProbeResult | { waiting: boolean }) => {
      if ('waiting' in reply) return onWait(reply.waiting);
      finish(reply);
    });
    port.onDisconnect.addListener(cancel);
    signal.addEventListener('abort', cancel);
    port.postMessage(profile);
  });
}

export async function requestModelList(connection: Connection): Promise<ListResult> {
  if (!normalizeBaseUrl(connection.baseUrl)) return { error: 'invalid' };
  if (!(await requestAccess(connection.baseUrl))) return { error: 'permission' };
  return await chrome.runtime.sendMessage({ type: 'model.list', connection }).catch(() => null)
    ?? { error: 'invalid' };
}
