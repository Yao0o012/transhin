import { ModelError } from './transport';

// Share limits across tabs and worker restarts without persisting text or credentials.
type Restriction = { waitUntil: number } | { error: 'auth' | 'quota' };

export async function restriction(id: string) {
  const key = 'restriction:' + id;
  const block = (await chrome.storage.session.get<Record<string, Restriction>>(key))[key];
  if (block && ('error' in block || block.waitUntil > Date.now())) return block;
}

export async function recordFailure(id: string, failure: unknown) {
  if (!(failure instanceof ModelError)) return;
  const { code, retryAt } = failure;
  const key = 'restriction:' + id;
  if (code === 'auth' || code === 'quota') {
    await chrome.storage.session.set({ [key]: { error: code } });
  } else if (code === 'rate' || (code === 'network' && retryAt)) {
    const waitUntil = Math.max(Date.now() + 1000, retryAt ?? 0);
    const block = await restriction(id);
    if (block && ('error' in block || block.waitUntil >= waitUntil)) return;
    await chrome.storage.session.set({ [key]: { waitUntil } });
  }
}

export function clearRestriction(id: string) {
  return chrome.storage.session.remove('restriction:' + id);
}
