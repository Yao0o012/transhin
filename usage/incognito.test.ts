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
  const request = withUsage({ address: 'sample', incognito: true, messages, modelRevisionKey: 'local' }, async allocation => {
    await allocation.sending();
    sent.resolve();
    // The worker stops before the asynchronous sent acknowledgement.
    return stop.promise;
  });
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
  await withUsage({ address: 'sample', incognito: true, messages }, async allocation => {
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
  await withUsage({ address: 'sample', incognito: true, messages }, async allocation => {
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

test('D28/D35 · local receipts and dispatch share one daily page, including across worker restarts', async () => {
  const sender = fixture();
  const address = { tabId: 7, documentId: 'synthetic' };
  let articleId = 0;
  Object.assign(chrome, { tabs: { sendMessage: async () => ({ articleId }) } });
  const { reportPageUsage, readUsage, withUsage } = await import('./service');
  const report = await reportPageUsage(address, true);
  await report({ queries: 3 });
  const before = await readUsage(sender);
  expect(before?.today.pages ?? 0).toBe(0);
  await Promise.all([
    report({ paragraphs: 3, hits: 2 }),
    report({ selections: 1 }),
    withUsage({ address, incognito: true, messages }, async allocation => {
      await allocation.sending();
      await allocation.sent();
      await expect(readUsage(sender)).resolves.toMatchObject({ today: { pages: 1, calls: 1, reserved: 30 } });
      await allocation.report({ calls: 1, input: 12, output: 6 });
      return 'ok';
    }),
  ]);
  vi.resetModules();
  const restarted = await import('./service');
  await (await restarted.reportPageUsage(address, true))({ paragraphs: 1 });
  await expect(restarted.readUsage(sender)).resolves.toMatchObject({
    today: { pages: 1, paragraphs: 4, queries: 3, hits: 2, selections: 1, calls: 1, reserved: 0, input: 12, output: 6 },
  });
  articleId++;
  await (await restarted.reportPageUsage(address, true))({ selections: 1 });
  await expect(restarted.readUsage(sender)).resolves.toMatchObject({ today: { pages: 2, selections: 2 } });
});

test('D39/D40 · a private receipt survives a session write outage without spending it twice', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const sender = fixture();
  const { readUsage, withUsage } = await import('./service');
  const local = chrome.storage.local;
  const get = local.get;
  local.get = (async (keys: string | object) => typeof keys === 'string' ? {} : { ...keys, dailyTokenLimit: 200 }) as typeof get;
  const session = chrome.storage.session;
  const set = session.set;
  const response = await withUsage({ address: 'sample', incognito: true, messages }, async allocation => {
    await allocation.sending();
    await allocation.sent();
    session.set = (async () => { throw new Error('Session storage unavailable'); }) as typeof set;
    await allocation.report({ calls: 1, samples: 1, unsplit: 220 });
    return '早安';
  });
  expect(response).toBe('早安');
  await expect(readUsage(sender)).rejects.toThrow();
  session.set = set;
  await expect(withUsage({ address: 'sample', incognito: true, messages }, async () => 'sent')).resolves.toMatchObject({ limit: { today: true } });
  vi.advanceTimersByTime(26_000);
  for (let i = 0; i < 2; i++) {
    await expect(readUsage(sender)).resolves.toMatchObject({ today: { calls: 1, samples: 1, unsplit: 220, reserved: 0 } });
  }
});

test.each(['first reply', 'final reply'])('D35 · leaving during the %s cannot recreate an article or add another daily page', async when => {
  const sender = fixture();
  const { reportPageUsage, readUsage, leaveArticle } = await import('./service');
  const address = { tabId: 7, documentId: 'synthetic' };
  const session = chrome.storage.session;
  session.remove = (async (name: string) => session.set({ [name]: undefined })) as typeof session.remove;
  let articleId = 0;
  Object.assign(chrome, { tabs: { sendMessage: async () => ({ articleId }) } });
  await (await reportPageUsage(address, true, 0))({ paragraphs: 1 });
  const old = Promise.withResolvers<void>();
  const allow = Promise.withResolvers<void>();
  let calls = 0;
  Object.assign(chrome.tabs, { sendMessage: async () => {
    const status = { articleId };
    if (++calls === (when === 'first reply' ? 1 : 2)) {
      old.resolve();
      await allow.promise;
    }
    return status;
  } });
  const receipt = reportPageUsage(address, true, 0).then(report => report({ paragraphs: 1 }));
  await old.promise;
  await leaveArticle({ ...address, articleId });
  articleId++;
  allow.resolve();
  await receipt;
  await expect(readUsage(sender)).resolves.toMatchObject({ today: { pages: 1, paragraphs: 2 } });
  expect((await session.get('usage:7:synthetic:0'))['usage:7:synthetic:0']).toBeUndefined();
  await (await reportPageUsage(address, true, 1))({ paragraphs: 1 });
  await expect(readUsage(sender)).resolves.toMatchObject({ today: { pages: 2, paragraphs: 3 } });
});
