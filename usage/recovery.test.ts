import { afterEach, expect, test, vi } from 'vitest';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
});

function storage() {
  const data: Record<string, unknown> = {};
  return {
    data,
    unavailable: false,
    async get(key: string | Record<string, unknown>) {
      if (typeof key === 'string') return { [key]: structuredClone(data[key]) };
      return Object.fromEntries(Object.entries(key).map(([name, fallback]) => [name, data[name] ?? fallback]));
    },
    async set(changes: Record<string, unknown>) {
      if (this.unavailable) throw new Error('Storage unavailable');
      Object.assign(data, structuredClone(changes));
    },
    async remove(names: string | string[]) {
      for (const key of [names].flat()) delete data[key];
    },
  };
}

function fixture() {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2031, 2, 10, 13, 15));
  const local = storage();
  const session = storage();
  const sender = { id: 'fixture', url: 'chrome-extension://fixture/options.html' };
  vi.stubGlobal('chrome', {
    runtime: { id: sender.id, getURL: (path: string) => 'chrome-extension://fixture/' + path },
    windows: { getLastFocused: async () => ({ incognito: false }) },
    storage: { session, local },
  });
  return { local, session, sender };
}

const sample = { address: 'sample', incognito: false, messages: [{ role: 'user', content: 'Good morning.' }] } as const;
const estimate = { calls: 1, input: 15, output: 15, estimatedInput: 15, estimatedOutput: 15, projectedOutput: true };
const actual = { calls: 1, unsplit: 220 };

test('D38/D39 · a late sample charge survives losing the worker during a session write outage', async () => {
  const { local, session, sender } = fixture();
  local.data.dailyTokenLimit = 200;
  const worker = await import('./service');
  await worker.withUsage(sample, async attempt => {
    await attempt.sending();
    await attempt.sent();
    await attempt.report(estimate);
    session.unavailable = true;
    await attempt.report(actual);
    return 'done';
  });
  await expect(worker.readUsage(sender)).rejects.toThrow();
  vi.resetModules();
  session.unavailable = false;
  vi.advanceTimersByTime(26_000);
  const restarted = await import('./service');
  for (let i = 0; i < 2; i++) {
    await expect(restarted.readUsage(sender)).resolves.toMatchObject({ today: { ...actual, reserved: 0 } });
  }
  await expect(restarted.withUsage(sample, async () => 'sent')).resolves.toMatchObject({ limit: { today: true } });
  expect(local.data.usage).toEqual({ day: new Date().setHours(0, 0, 0, 0), tokens: actual });
});

function articleFixture() {
  const { local, session } = fixture();
  const address = { tabId: 4, documentId: 'synthetic-document' };
  const popup = { id: 'fixture', url: 'chrome-extension://fixture/popup.html' };
  Object.assign(chrome, { tabs: { query: async () => [{ id: 4, incognito: false }], sendMessage: async () => ({ articleId: 0 }) } });
  local.data.pageTokenLimit = 200;
  return { local, session, address, popup, request: { ...sample, address } };
}

test.each(['same day', 'next day'])('D35/D39 · the %s worker adjusts only the surviving original article after losing session writes', async when => {
  const { local, session, address, popup, request } = articleFixture();
  const worker = await import('./service');
  await worker.withUsage(request, async attempt => {
    await attempt.sending();
    await attempt.sent();
    await attempt.report(estimate);
    session.unavailable = true;
    await attempt.report(actual);
    await attempt.report(actual);
    return 'done';
  });
  expect(JSON.stringify(local.data)).not.toMatch(/usage:|synthetic-document|tabId|documentId|Good morning/);
  if (when === 'next day') vi.setSystemTime(new Date(2031, 2, 11, 13, 15));
  session.unavailable = false;
  for (let i = 0; i < 2; i++) {
    vi.resetModules();
    const restarted = await import('./service');
    const usage = await restarted.readUsage(popup, address, 1);
    expect(usage?.page).toMatchObject({ ...actual, reserved: 0 });
    expect(session.data.usageProjectionPages).toBeUndefined();
    if (when === 'same day') expect(usage?.today).toMatchObject({ ...actual, reserved: 0 });
    else expect(usage?.today).toEqual({ reserved: 0 });
    await expect(restarted.withUsage(request, async () => 'sent')).resolves.toMatchObject({ limit: { page: true, today: false } });
  }
});

test('D39 · the article survives separate interruptions while recovering its estimate and correction', async () => {
  const { session, address, popup, request } = articleFixture();
  const worker = await import('./service');
  await worker.withUsage(request, async attempt => {
    await attempt.sending();
    await attempt.sent();
    session.unavailable = true;
    await attempt.report(estimate);
    await attempt.report(actual);
    return 'done';
  });
  vi.resetModules();
  session.unavailable = false;
  const set = session.set.bind(session);
  session.set = async updates => {
    if (updates.usageCorrection) throw new Error('Interrupted between estimate and report');
    return set(updates);
  };
  await expect((await import('./service')).readUsage(popup, address, 1)).rejects.toThrow();
  vi.resetModules();
  session.set = set;
  await expect((await import('./service')).readUsage(popup, address, 1)).resolves.toMatchObject({
    page: { ...actual, reserved: 0 }, today: { ...actual, reserved: 0 },
  });
});

test('D39 · interrupted recovery of two corrections counts each once and preserves unrelated usage', async () => {
  const { local, session, sender } = fixture();
  const worker = await import('./service');
  const reports: ((tokens: typeof actual) => Promise<void>)[] = [];
  for (const first of [estimate, estimate, { calls: 1, unsplit: 52 }]) {
    await worker.withUsage(sample, async attempt => {
      await attempt.sending();
      await attempt.sent();
      await attempt.report(first);
      reports.push(attempt.report);
      return 'done';
    });
  }
  session.unavailable = true;
  await reports[0]!(actual);
  await reports[1]!({ calls: 1, unsplit: 17 });
  vi.resetModules();
  session.unavailable = false;
  const set = session.set.bind(session);
  session.set = async updates => {
    if (updates.usageCorrection === null) throw new Error('Interrupted after the first daily adjustment');
    return set(updates);
  };
  await expect((await import('./service')).readUsage(sender)).rejects.toThrow();
  session.set = set;
  const tokens = { calls: 3, unsplit: 52 + 220 + 17 };
  for (let i = 0; i < 2; i++) {
    vi.resetModules();
    await expect((await import('./service')).readUsage(sender)).resolves.toMatchObject({ today: { ...tokens, reserved: 0 } });
    expect(local.data.usage).toEqual({ day: new Date().setHours(0, 0, 0, 0), tokens });
  }
});

test.each([true, false])('D38/D40 · only the estimate survives worker loss with no writable store (incognito %s)', async incognito => {
  const { local, session, sender } = fixture();
  let windowId = 1;
  Object.assign(chrome.windows, {
    getAll: async () => [{ id: windowId, incognito }],
    getLastFocused: async () => ({ incognito }),
  });
  const worker = await import('./service');
  await worker.withUsage({ ...sample, incognito }, async attempt => {
    await attempt.sending();
    await attempt.sent();
    session.unavailable = true;
    // Incognito must not fall back to local even when it is available.
    local.unavailable = !incognito;
    await attempt.report(actual);
    return 'done';
  });
  await expect(worker.readUsage(sender)).rejects.toThrow();
  vi.resetModules();
  session.unavailable = local.unavailable = false;
  vi.advanceTimersByTime(26_000);
  const restarted = await import('./service');
  const usage = await restarted.readUsage(sender);
  expect(usage?.today).toMatchObject({ ...estimate, reserved: 0 });
  expect(usage?.today.unsplit).toBeUndefined();
  if (incognito) {
    await restarted.updatePrivateWindows(windowId, false);
    windowId++;
    expect((await restarted.readUsage(sender))?.today).toEqual({ reserved: 0 });
    expect(local.data).toEqual({});
  }
});

test.each(['worker restart', 'last window closure'])('D40 · an unstaged private correction cannot escape through %s', async event => {
  const { local, session, sender } = fixture();
  let windowId = 1;
  Object.assign(chrome.windows, {
    getAll: async () => [{ id: windowId, incognito: true }],
    getLastFocused: async () => ({ incognito: true }),
  });
  let worker = await import('./service');
  await worker.withUsage({ ...sample, incognito: true }, async attempt => {
    await attempt.sending();
    await attempt.sent();
    await attempt.report(estimate);
    session.unavailable = true;
    await attempt.report(actual);
    return 'done';
  });
  await expect(worker.readUsage(sender)).rejects.toThrow();
  session.unavailable = false;
  if (event === 'worker restart') {
    vi.resetModules();
    worker = await import('./service');
    expect((await worker.readUsage(sender))?.today).toMatchObject({ ...estimate, reserved: 0 });
  }
  await worker.updatePrivateWindows(windowId, false);
  windowId++;
  expect((await worker.readUsage(sender))?.today).toEqual({ reserved: 0 });
  expect(local.data).toEqual({});
});

test('D35/D39 · a new browser session inherits only the corrected regular total', async () => {
  const { session, address, popup, request } = articleFixture();
  const worker = await import('./service');
  await worker.withUsage(request, async attempt => {
    await attempt.sending();
    await attempt.sent();
    await attempt.report(estimate);
    session.unavailable = true;
    await attempt.report(actual);
    return 'done';
  });
  vi.resetModules();
  Object.assign(chrome.storage, { session: storage() });
  const restarted = await import('./service');
  const usage = await restarted.readUsage(popup, address, 1);
  expect(usage?.today).toMatchObject({ ...actual, reserved: 0 });
  expect(usage?.page).toEqual({ reserved: 0 });
});
