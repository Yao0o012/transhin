import type { ModelRef } from './profile';
import { ModelError } from './transport';

// A page must stop on account errors, even when a concurrent request also imposes a cooldown.
type Restriction = {
  stop?: { code: 'auth' | 'quota'; token: string };
  waitUntil?: number;
};

function restrictionKey({ id, revision }: ModelRef) {
  return 'restriction:' + id + ':' + revision;
}

export async function restriction(profile: ModelRef): Promise<Restriction> {
  const key = restrictionKey(profile);
  const block = (await chrome.storage.session.get<Record<string, Restriction>>(key))[key] ?? {};
  if (block.waitUntil && block.waitUntil <= Date.now()) delete block.waitUntil;
  return block;
}

export async function recordFailure(profile: ModelRef, failure: unknown) {
  if (!(failure instanceof ModelError)) return;
  const { code, retryAt } = failure;
  const key = restrictionKey(profile);
  await navigator.locks.request(key, async () => {
    const block = await restriction(profile);
    if (code === 'auth' || code === 'quota') {
      block.stop = { code, token: crypto.randomUUID() };
    } else if (code === 'rate' || (code === 'network' && retryAt)) {
      block.waitUntil = Math.max(block.waitUntil ?? 0, Date.now() + 1000, retryAt ?? 0);
    } else return;
    await chrome.storage.session.set({ [key]: block });
  });
}

export function clearRestriction(profile: ModelRef, repaired?: string) {
  const key = restrictionKey(profile);
  return navigator.locks.request(key, async () => {
    if (!repaired) return chrome.storage.session.remove(key);
    // A sample can only clear the error the user observed before starting it.
    const block = await restriction(profile);
    if (block.stop?.token !== repaired) return;
    delete block.stop;
    await chrome.storage.session.set({ [key]: block });
  });
}
