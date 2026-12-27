import { backoff } from './failure';
import { accessRemoved, type ModelRef } from './profile';
import { ModelError } from './transport';

export type AccountStop = Pick<ModelRef, 'id' | 'revision'> & {
  type: 'account.stop';
  code: 'auth' | 'quota';
  fromPage: boolean;
};

// An idle or paused reader must not resume when a successful sample clears the stop.
// Only contact already injected readers. Never send the stored profile to a tab.
async function notifyReaders({ id, revision }: ModelRef, code: AccountStop['code'], pageTab?: number) {
  for (const tab of await chrome.tabs.query({})) {
    if (tab.id !== undefined) {
      const message: AccountStop = { type: 'account.stop', id, revision, code, fromPage: tab.id === pageTab };
      void chrome.tabs.sendMessage(tab.id, message, { frameId: 0 }).catch(() => {});
    }
  }
}

// A page must stop on account errors, even when a concurrent request also imposes a cooldown.
type Restriction = {
  stop?: { code: 'auth' | 'quota'; token: string };
  waitUntil?: number;
};

function restrictionKey({ id, revision }: ModelRef) {
  return 'restriction:' + id + ':' + revision;
}

// Options pages have no reader to receive revocation and account stops.
// Cancel the operation even if access is restored before its next check.
export function watchSample(profile: ModelRef, observed?: string) {
  const key = restrictionKey(profile);
  const controller = new AbortController();
  function changed(changes: Record<string, chrome.storage.StorageChange>) {
    const block = changes[key]?.newValue as Restriction | undefined;
    if (block?.stop && block.stop.token !== observed) controller.abort(new ModelError(block.stop.code));
  }
  function revoked({ origins }: chrome.permissions.Permissions) {
    if (origins && accessRemoved(profile.baseUrl, origins)) controller.abort(new BlockedRequest('permission'));
  }
  chrome.permissions.onRemoved.addListener(revoked);
  chrome.storage.session.onChanged.addListener(changed);
  return {
    signal: controller.signal,
    release() {
      chrome.storage.session.onChanged.removeListener(changed);
      chrome.permissions.onRemoved.removeListener(revoked);
    },
  };
}

export async function restriction(profile: ModelRef): Promise<Restriction> {
  const key = restrictionKey(profile);
  const block = (await chrome.storage.session.get<Record<string, Restriction>>(key))[key] ?? {};
  if (block.waitUntil && block.waitUntil <= Date.now()) delete block.waitUntil;
  return block;
}

// A saved restriction can change while admission or a host permission
// check is pending. An unsent operation must not renew it or spend a retry.
export class BlockedRequest extends ModelError {}

export async function checkAvailability(profile: ModelRef, repairing?: string) {
  const block = await restriction(profile);
  if (block.waitUntil) throw new BlockedRequest('rate', block.waitUntil);
  if (block.stop && block.stop.token !== repairing) throw new BlockedRequest(block.stop.code);
}

export async function recordFailure(profile: ModelRef, failure: unknown, attempt?: { retries: number; pageTab?: number }) {
  if (!(failure instanceof ModelError) || failure instanceof BlockedRequest) return;
  const { code, retryAt } = failure;
  // A 503 can include Retry-After, but it governs only that operation.
  if (code !== 'auth' && code !== 'quota' && code !== 'rate') return;
  const key = restrictionKey(profile);
  await navigator.locks.request(key, async () => {
    const block = await restriction(profile);
    if (code === 'auth' || code === 'quota') {
      block.stop = { code, token: crypto.randomUUID() };
    } else {
      const delay = backoff(code, attempt?.retries ?? 0);
      block.waitUntil = Math.max(block.waitUntil ?? 0, Date.now() + delay, retryAt ?? 0);
    }
    await chrome.storage.session.set({ [key]: block });
    if (code === 'auth' || code === 'quota') await notifyReaders(profile, code, attempt?.pageTab);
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
