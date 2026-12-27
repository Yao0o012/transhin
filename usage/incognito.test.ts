import { afterEach, expect, test, vi } from 'vitest';
import { withUsage } from './service';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
});

const messages = [{ role: 'user', content: 'Good morning.' }] as const;

function fixture() {
  const session: Record<string, unknown> = {};
  const sender = { id: 'test', url: 'chrome-extension://test/options.html' };
  vi.stubGlobal('chrome', {
    runtime: { id: sender.id, getURL: (path: string) => 'chrome-extension://test/' + path },
    windows: { getLastFocused: async () => ({ incognito: true }), getAll: async () => [{ incognito: true, id: 1 }] },
    storage: {
      local: { get: async (keys: string | object) => typeof keys === 'string' ? {} : keys },
      session: {
        get: async (key: string) => ({ [key]: structuredClone(session[key]) }),
        set: async (changes: object) => { Object.assign(session, structuredClone(changes)); },
      },
    },
  });
  return sender;
}

test('D38/D40 · an interrupted Incognito handoff holds the slot until timeout, then charges only its estimate', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const sender = fixture();
  const sent = Promise.withResolvers<void>();
  const stop = Promise.withResolvers<string>();
  const request = withUsage('sample', true, messages, async allocation => {
    await allocation.sending();
    sent.resolve();
    // The worker stops before the asynchronous sent acknowledgement.
    return stop.promise;
  }, undefined, 'local');
  try {
    await sent.promise;
    vi.resetModules();
    const { readUsage, interruptedSlots } = await import('./service');
    const deadline = Date.now() + 25_000;
    await expect(interruptedSlots('local')).resolves.toEqual([deadline]);
    await expect(readUsage(sender)).resolves.toMatchObject({ today: { reserved: 30, calls: 1 } });
    vi.advanceTimersByTime(25_000);
    await expect(interruptedSlots('local')).resolves.toEqual([]);
    await expect(readUsage(sender)).resolves.toMatchObject({ today: { reserved: 0, calls: 1, estimatedInput: 15, estimatedOutput: 15 } });
  } finally {
    stop.resolve('');
    await request;
  }
});

test('D38/D40 · losing the callback after a private daily write cannot charge the same receipt twice', async () => {
  const sender = fixture();
  const set = chrome.storage.session.set;
  chrome.storage.session.set = (async (changes: Record<string, unknown>) => {
    await set(changes);
    if ('usage' in changes) throw new Error('Worker interrupted');
  }) as typeof set;
  await withUsage('sample', true, messages, async allocation => {
    await allocation.sending();
    await allocation.sent();
    await allocation.report({ calls: 1, unsplit: 17 });
    return 'ok';
  });
  chrome.storage.session.set = set;
  vi.resetModules();
  const { readUsage } = await import('./service');
  await expect(readUsage(sender)).resolves.toMatchObject({ today: { reserved: 0, calls: 1, unsplit: 17 } });
});

test('D40 · a popup on an inaccessible tab reads its own window even when focus moves', async () => {
  const sender = fixture();
  await withUsage('sample', true, messages, async allocation => {
    await allocation.sending();
    await allocation.sent();
    await allocation.report({ calls: 1, unsplit: 17 });
    return 'ok';
  });
  Object.assign(chrome.windows, { getLastFocused: async () => ({ id: 2, incognito: false }) });
  Object.assign(chrome, {
    tabs: { query: async ({ windowId }: { windowId: number }) => [{ id: 3, windowId, incognito: windowId === 1 }] },
  });
  const { readUsage } = await import('./service');
  const popup = { ...sender, url: 'chrome-extension://test/popup.html' };
  await expect(readUsage(popup, undefined, 1)).resolves.toMatchObject({ incognito: true, today: { calls: 1, unsplit: 17 } });
  await expect(readUsage(popup, undefined, 2)).resolves.toMatchObject({ incognito: false, today: { reserved: 0 } });
  await expect(readUsage(popup)).resolves.toBeUndefined();
});
