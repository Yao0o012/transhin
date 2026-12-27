import { setImmediate } from 'node:timers/promises';
import { afterEach, expect, test, vi } from 'vitest';
import { updateConcurrency, withTranslationSlot } from './concurrency';
import { handleModels } from './service';
import { readUsage, withUsage } from '../usage/service';
import type { Profile } from './profile';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function sampleService(baseUrl: string, permitted = async () => true) {
  const profile: Profile = {
    id: crypto.randomUUID(), name: 'Test', provider: 'custom', modelId: 'sample', revision: 1, hasKey: true, baseUrl,
  };
  const sender = { id: 'fixture', url: 'chrome-extension://fixture/options.html' };
  const data: Record<string, unknown> = { models: { profiles: [{ ...profile, apiKey: 'synthetic-key' }] } };
  const session: Record<string, unknown> = {};
  vi.stubGlobal('chrome', {
    windows: { getLastFocused: async () => ({ incognito: false }) },
    runtime: { id: sender.id, getURL: (path: string) => 'chrome-extension://fixture/' + path },
    permissions: { contains: permitted, onRemoved: { addListener() {}, removeListener() {} } },
    storage: {
      local: {
        setAccessLevel: async () => {},
        get: async (key: string | Record<string, unknown>) => typeof key === 'string'
          ? { [key]: data[key] }
          : Object.fromEntries(Object.entries(key).map(([name, value]) => [name, data[name] ?? value])),
        set: async (values: Record<string, unknown>) => { Object.assign(data, values); },
      },
      session: {
        onChanged: { addListener() {}, removeListener() {} },
        get: async (key: string) => ({ [key]: structuredClone(session[key]) }),
        set: async (values: Record<string, unknown>) => { Object.assign(session, values); },
        remove: async (name: string) => { delete session[name]; },
      },
    },
  });
  const calls: Array<(result?: Response) => void> = [];
  vi.stubGlobal('fetch', async (_url: string, { signal }: { signal: AbortSignal }) => new Promise<Response>((resolve, reject) => {
    signal.throwIfAborted();
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    calls.push(result => resolve(result ?? Response.json({ choices: [{ message: { content: '早安' } }] })));
  }));
  const probe = (signal?: AbortSignal) => handleModels({ type: 'model.test', profile }, sender, { signal });
  const list = () => handleModels({ type: 'model.list', connection: { ...profile, apiKey: '' } }, sender);
  return { probe, list, calls, profile, sender, session, data, usage: () => readUsage(sender) };
}

test('D21 · sample translations to the same loopback profile wait their turn even with a key', async () => {
  // Node's native timeout signal ignores fake clocks. Use the same controlled
  // timer for each transport so two 24 s calls can precede a third one.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.spyOn(AbortSignal, 'timeout').mockImplementation(delay => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), delay);
    return controller.signal;
  });
  const { probe, calls, usage } = sampleService('https://127.9.1.2/v1');
  const results = [probe(), probe(), probe()];
  for (const [i, result] of results.entries()) {
    await setImmediate();
    expect(calls).toHaveLength(i + 1);
    // The fixed sample messages occupy 137 UTF-8 bytes. Only the active sample reserves tokens.
    await expect(usage()).resolves.toMatchObject({ today: { reserved: 92 } });
    await vi.advanceTimersByTimeAsync(24_000);
    calls[i]!();
    await expect(result).resolves.toEqual({ text: '早安' });
    await expect(usage()).resolves.toMatchObject({
      today: { calls: i + 1, samples: i + 1, output: (i + 1) * 2, estimatedOutput: (i + 1) * 2 },
    });
  }
  await expect(usage()).resolves.toMatchObject({ today: { reserved: 0 } });
});

test('D22 · queued documents rotate once per turn even when an earlier document has several pending batches', async () => {
  const { probe, calls, profile } = sampleService('http://localhost:11434/v1');
  const held = probe();
  await setImmediate();
  const sent: string[] = [];
  const cancelled = new AbortController();
  const queue = (documentId: string, batch: number, signal?: AbortSignal) =>
    withTranslationSlot(profile, async () => { sent.push(documentId + batch); }, { prefetch: true, documentId, signal });
  const waiting = [
    queue('A', 1), queue('A', 2), queue('A', 3),
    queue('B', 1), queue('B', 2, cancelled.signal), queue('B', 3),
    queue('C', 1), queue('C', 2),
  ];
  cancelled.abort();
  const results = Promise.allSettled(waiting);
  expect(sent).toEqual([]);
  calls[0]!();
  await held;
  expect((await results).filter(r => r.status === 'rejected')).toHaveLength(1);
  expect(sent).toEqual(['A1', 'B1', 'C1', 'A2', 'B3', 'C2', 'A3']);
});

test('D26 · the longest concurrent Retry-After applies even while final host checks are pending', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const grant = Promise.withResolvers<boolean>();
  let checks = 0;
  const { probe, list, calls, usage } = sampleService('https://model.test/v1', async () =>
    ++checks > 2 && checks <= 4 ? grant.promise : true);
  const first = probe();
  const second = probe();
  await setImmediate();
  expect(calls).toHaveLength(2);
  const sample = probe();
  const models = list();
  await setImmediate();
  expect(checks).toBe(4);
  const limited = (seconds: string) => new Response(null, { status: 429, headers: { 'Retry-After': seconds } });
  calls[1]!(limited('6'));
  await expect(second).resolves.toEqual({ error: 'rate' });
  vi.advanceTimersByTime(1000);
  calls[0]!(limited('2'));
  await expect(first).resolves.toEqual({ error: 'rate' });
  grant.resolve(true);
  await setImmediate();
  expect(calls).toHaveLength(2);
  await expect(sample).resolves.toEqual({ error: 'rate' });
  await expect(models).resolves.toEqual({ error: 'rate' });
  await expect(usage()).resolves.toMatchObject({ today: { calls: 2, samples: 2, reserved: 0 } });
  vi.advanceTimersByTime(4999);
  await expect(probe()).resolves.toEqual({ error: 'rate' });
  await expect(list()).resolves.toEqual({ error: 'rate' });
  vi.advanceTimersByTime(1);
  const next = probe();
  await setImmediate();
  expect(calls).toHaveLength(3);
  calls[2]!();
  await expect(next).resolves.toEqual({ text: '早安' });
});

test('D26 · transport timeout releases one cloud slot at 25 seconds measured from dispatch', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.spyOn(AbortSignal, 'timeout').mockImplementation(delay => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), delay);
    return controller.signal;
  });
  const permission = Promise.withResolvers<boolean>();
  const { probe, calls, usage } = sampleService('https://model.test/v1', () => permission.promise);
  const first = probe();
  await setImmediate();
  await vi.advanceTimersByTimeAsync(30_000);
  expect(calls).toHaveLength(0);
  permission.resolve(true);
  await setImmediate();
  expect(calls).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(1_000);
  const others = [probe(), probe(), probe()];
  await setImmediate();
  await vi.advanceTimersByTimeAsync(23_999);
  expect(calls).toHaveLength(3);
  await vi.advanceTimersByTimeAsync(1);
  await expect(first).resolves.toEqual({ error: 'network' });
  await setImmediate();
  expect(calls).toHaveLength(4);
  for (const complete of calls.slice(1)) complete();
  for (const other of others) await expect(other).resolves.toEqual({ text: '早安' });
  await expect(usage()).resolves.toMatchObject({ today: { reserved: 0, calls: 4, samples: 4 } });
});

test('D31 · a stalled response body releases its slot and settles the estimate on timeout', async () => {
  const timeout = new AbortController();
  vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(timeout.signal);
  const { probe, calls, usage } = sampleService('http://localhost:11434/v1');
  const first = probe();
  await setImmediate();
  // Response headers have arrived, but the body reader has not finished.
  const body = new TransformStream();
  calls[0]!(new Response(body.readable));
  await setImmediate();
  timeout.abort();
  await setImmediate();
  await expect(usage()).resolves.toMatchObject({
    today: { calls: 1, samples: 1, input: 46, output: 46, estimatedInput: 46, estimatedOutput: 46, reserved: 0 },
  });
  await expect(first).resolves.toEqual({ error: 'network' });
  const second = probe();
  await setImmediate();
  expect(calls).toHaveLength(2);
  await body.writable.abort();
  calls[1]!();
  await expect(second).resolves.toEqual({ text: '早安' });
  await expect(usage()).resolves.toMatchObject({ today: { calls: 2, samples: 2, input: 92, output: 48, reserved: 0 } });
});

test('D31/D38 · late reliable usage corrects the cancelled sample without consuming a newer reservation', async () => {
  const { probe, calls, usage } = sampleService('https://model.test/v1');
  const cancelled = new AbortController();
  const first = probe(cancelled.signal);
  await setImmediate();
  const body = new TransformStream();
  calls[0]!(new Response(body.readable));
  await setImmediate();
  cancelled.abort();
  cancelled.abort();
  await expect(first).resolves.toEqual({ error: 'network' });
  const second = probe();
  await setImmediate();
  await expect(usage()).resolves.toMatchObject({
    today: { calls: 2, samples: 2, input: 46, output: 46, projectedOutput: true, reserved: 92 },
  });
  const late = Response.json({
    usage: { prompt_tokens: 123, completion_tokens: 4 },
    choices: [{ message: { content: '迟到' } }],
  });
  await late.body!.pipeTo(body.writable);
  await setImmediate();
  const corrected = (await usage())!.today;
  expect(corrected).toMatchObject({ calls: 2, samples: 2, input: 123, output: 4, reserved: 92 });
  expect(corrected.projectedOutput || corrected.estimatedInput || corrected.estimatedOutput).toBeFalsy();
  calls[1]!(Response.json({ usage: { total_tokens: 17 } }));
  await expect(second).resolves.toEqual({ error: 'invalid' });
  await expect(usage()).resolves.toMatchObject({
    today: { calls: 2, samples: 2, input: 123, output: 4, unsplit: 17, reserved: 0 },
  });
});

test('D26/D31 · timing out on the error body still honors the service cooldown in the headers', async () => {
  const timeout = new AbortController();
  vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(timeout.signal);
  const { probe, calls, usage } = sampleService('https://model.test/v1');
  const first = probe();
  await setImmediate();
  const body = new TransformStream();
  calls[0]!(new Response(body.readable, { status: 429, headers: { 'Retry-After': '12' } }));
  await setImmediate();
  timeout.abort();
  await expect(first).resolves.toEqual({ error: 'rate' });
  await expect(probe()).resolves.toEqual({ error: 'rate' });
  await body.writable.abort();
  expect(calls).toHaveLength(1);
  await expect(usage()).resolves.toMatchObject({ today: { calls: 1, reserved: 0, input: 46, output: 46 } });
});

test('D30/D31 · a late total-only report preserves the known zero output of another attempt', async () => {
  const { probe, calls, usage } = sampleService('https://model.test/v1');
  const first = probe();
  await setImmediate();
  calls[0]!(Response.json({ usage: { prompt_tokens: 8, completion_tokens: 0 } }));
  await first;
  const cancelled = new AbortController();
  const second = probe(cancelled.signal);
  await setImmediate();
  const body = new TransformStream();
  calls[1]!(new Response(body.readable));
  await setImmediate();
  cancelled.abort();
  await second;
  const late = Response.json({ usage: { total_tokens: 13 } });
  await late.body!.pipeTo(body.writable);
  await setImmediate();
  await expect(usage()).resolves.toMatchObject({
    today: { calls: 2, samples: 2, input: 8, output: 0, unsplit: 13, reserved: 0 },
  });
});

test('D38 · duplicate end notifications during settlement apply one correction and leave the other attempt intact', async () => {
  const { probe, calls, usage } = sampleService('https://model.test/v1');
  const held = probe();
  await setImmediate();
  await withUsage({ address: 'sample', incognito: false, messages: [{ role: 'user', content: 'Hello.' }] }, async attempt => {
    await attempt.sent();
    const estimate = {
      calls: 1, samples: 1, input: 12, output: 12, estimatedInput: 12, estimatedOutput: 12, projectedOutput: true,
    };
    const actual = { calls: 1, samples: 1, input: 7, output: 2 };
    await Promise.all([
      attempt.report(estimate), attempt.report(), attempt.report(estimate),
      attempt.report(actual), attempt.report(actual), attempt.report(),
    ]);
    return 'done';
  });
  await expect(usage()).resolves.toMatchObject({
    today: { calls: 2, samples: 2, input: 7, output: 2, reserved: 92 },
  });
  calls[0]!(Response.json({ usage: { total_tokens: 31 } }));
  await held;
  await expect(usage()).resolves.toMatchObject({
    today: { calls: 2, samples: 2, input: 7, output: 2, unsplit: 31, reserved: 0 },
  });
});

test('D38 · browser exit during a sample retains the reservation until its deadline and charges it only once', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2030, 0, 1, 12));
  const { probe, calls, sender, session, data } = sampleService('http://localhost:11434/v1');
  void probe();
  await setImmediate();
  expect(calls).toHaveLength(1);
  for (const key of Object.keys(session)) delete session[key];
  vi.resetModules();
  const restarted = await import('../usage/service');
  vi.advanceTimersByTime(24_999);
  await expect(restarted.readUsage(sender)).resolves.toMatchObject({ today: { reserved: 92, calls: 1 } });
  expect(JSON.stringify(data.usage)).not.toMatch(/synthetic|localhost|Good morning|Translate|sample-key/);
  vi.advanceTimersByTime(1);
  for (let i = 0; i < 2; i++) {
    await expect(restarted.readUsage(sender)).resolves.toMatchObject({
      today: { reserved: 0, calls: 1, samples: 1, input: 46, output: 46, estimatedInput: 46, estimatedOutput: 46 },
    });
  }
  expect(calls).toHaveLength(1);
});

test('D38 · a restarted worker cannot reuse a single busy slot early or strand the next queued sample', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(new Date(2030, 0, 1, 12));
  const { probe, calls, sender, profile } = sampleService('http://localhost:11434/v1');
  void probe();
  await setImmediate();
  expect(calls).toHaveLength(1);
  vi.resetModules();
  const restarted = await import('./service');
  const next = restarted.handleModels({ type: 'model.test', profile }, sender);
  await setImmediate();
  await vi.advanceTimersByTimeAsync(24_999);
  expect(calls).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(1);
  await setImmediate();
  expect(calls).toHaveLength(2);
  calls[1]!();
  await expect(next).resolves.toEqual({ text: '早安' });
});

test('D39 · unreadable usage blocks a protected sample and requires a new action after recovery', async () => {
  const { probe, calls, data } = sampleService('https://model.test/v1');
  Object.defineProperty(data, 'usage', { get() { throw new Error('Storage unavailable'); }, configurable: true });
  await expect(probe()).resolves.toEqual({ error: 'usageStorage' });
  delete data.usage;
  await setImmediate();
  expect(calls).toHaveLength(0);
  const next = probe();
  await setImmediate();
  expect(calls).toHaveLength(1);
  calls[0]!();
  await expect(next).resolves.toEqual({ text: '早安' });
});

test('D34/D38 · a batch waiting on another profile wakes at the interrupted reservation deadline without a panel', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(new Date(2030, 0, 1, 12));
  const { probe, calls, data } = sampleService('https://model.test/v1');
  data.dailyTokenLimit = 92;
  void probe();
  await setImmediate();
  expect(calls).toHaveLength(1);
  vi.resetModules();
  const restarted = await import('../usage/service');
  const signal = new AbortController().signal;
  const dispatch = () => restarted.withUsage({
    address: 'sample', incognito: false, waitSignal: signal, messages: [{ role: 'user', content: 'Waiting' }],
  }, async () => 'sent');
  const result = await dispatch();
  if (typeof result === 'string' || !result.settlement) throw new Error('Expected an unsettled reservation');
  let awake = false;
  void result.settlement.then(() => { awake = true; });
  await vi.advanceTimersByTimeAsync(24_999);
  expect(awake).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(awake).toBe(true);
  await expect(dispatch()).resolves.toMatchObject({ limit: { today: true } });
  expect(calls).toHaveLength(1);
});

test('D39 · a corrupt daily total is not a new profile and cannot turn an active daily limit into free credit', async () => {
  const { probe, calls, data } = sampleService('https://model.test/v1');
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  data.usage = { day: today.getTime(), tokens: { input: -1000, output: 0 } };
  data.dailyTokenLimit = 1;
  const result = probe();
  await setImmediate();
  expect(calls).toHaveLength(0);
  await expect(result).resolves.toEqual({ error: 'usageStorage' });
  expect(data.usage).toEqual({ day: today.getTime(), tokens: { input: -1000, output: 0 } });
});

test('D39 · a failed session write on return cannot lose the usage or let the next call spend it', async () => {
  const { probe, calls, data, session, usage } = sampleService('https://model.test/v1');
  data.dailyTokenLimit = 200;
  const first = probe();
  await setImmediate();
  await expect(usage()).resolves.toMatchObject({ today: { reserved: 92, calls: 1 } });
  const held = session.usageReservations;
  Object.defineProperty(session, 'usageReservations', {
    get() { return held; }, set() { throw new Error('Session write failed'); }, configurable: true,
  });
  calls[0]!(Response.json({ usage: { total_tokens: 220 }, choices: [{ message: { content: '早安' } }] }));
  await expect(first).resolves.toEqual({ text: '早安' });
  Object.defineProperty(session, 'usageReservations', { value: held, writable: true });
  await expect(usage()).resolves.toMatchObject({ today: { reserved: 0, unsplit: 220, calls: 1 } });
  await expect(probe()).resolves.toEqual({ error: 'dailyLimit' });
  expect(calls).toHaveLength(1);
});

test('D38 · a slow durable handoff does not shorten the 25 seconds measured from fetch', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2030, 0, 1, 12));
  const { probe, calls, sender } = sampleService('https://model.test/v1');
  const area = chrome.storage.local;
  const write = area.set.bind(area);
  area.set = (async (values: Record<string, unknown>) => {
    if (values.usage) vi.advanceTimersByTime(1000);
    await write(values);
  }) as typeof area.set;
  let sentAt = 0;
  const fetch = globalThis.fetch;
  vi.stubGlobal('fetch', (...args: Parameters<typeof fetch>) => {
    sentAt = Date.now();
    return fetch(...args);
  });
  void probe();
  await setImmediate();
  expect(calls).toHaveLength(1);
  area.set = write;
  vi.resetModules();
  const restarted = await import('../usage/service');
  vi.setSystemTime(sentAt + 24_999);
  await expect(restarted.readUsage(sender)).resolves.toMatchObject({ today: { reserved: 92 } });
  vi.setSystemTime(sentAt + 25_000);
  await expect(restarted.readUsage(sender)).resolves.toMatchObject({ today: { reserved: 0, calls: 1 } });
});

test.each(['replace', 'delete', 'rename'])('D42 · a saved sample and list recheck the revision after permission waits (%s)', async action => {
  const grant = Promise.withResolvers<boolean>();
  const { probe, list, calls, profile, data, usage } = sampleService('https://model.test/v1', () => grant.promise);
  const pending = [probe(), list()];
  await setImmediate();
  await expect(usage()).resolves.toMatchObject({ today: { reserved: 92 } });
  data.models = { profiles: action === 'delete' ? [] : [{
    ...profile, name: 'Renamed',
    ...(action === 'replace' ? { revision: 2, apiKey: 'replacement' } : { apiKey: 'synthetic-key' }),
  }] };
  grant.resolve(true);
  await setImmediate();
  expect(calls).toHaveLength(action === 'rename' ? 2 : 0);
  for (const finish of calls) finish(Response.json({
    choices: [{ message: { content: '早安' } }], data: [{ id: 'sample' }],
  }));
  await expect(Promise.all(pending)).resolves.toEqual(action === 'rename'
    ? [{ text: '早安' }, { ids: ['sample'] }] : [{ error: 'changed' }, { error: 'changed' }]);
  const { today } = (await usage())!;
  expect(today.reserved).toBe(0);
  expect(today.calls ?? 0).toBe(action === 'rename' ? 1 : 0);
});

test.each(['local', 'session'] as const)('D38/D39 · a late correction survives failed %s writes and reopens with both balances intact', async area => {
  const { data, sender } = sampleService('https://model.test/v1');
  const address = { tabId: 4, documentId: 'document' };
  Object.assign(chrome, { tabs: { sendMessage: async () => ({ articleId: 0 }), query: async () => [{ id: 4, incognito: false }] } });
  data.pageTokenLimit = 200;
  data.dailyTokenLimit = 500;
  const messages = [{ role: 'user', content: 'Good morning.' }];
  const store = chrome.storage[area];
  const write = store.set;
  const report = { calls: 1, unsplit: 220 };
  await withUsage({ address, incognito: false, messages }, async attempt => {
    await attempt.sending();
    await attempt.sent();
    await attempt.report({ calls: 1, input: 15, output: 15, estimatedInput: 15, estimatedOutput: 15, projectedOutput: true });
    store.set = (async () => { throw new Error('Write unavailable'); }) as typeof write;
    await attempt.report(report);
    await expect(readUsage(sender)).rejects.toThrow();
    store.set = write;
    await attempt.report(report);
    return 'done';
  });
  await expect(withUsage({ address, incognito: false, messages }, async () => 'sent')).resolves.toMatchObject({ limit: { page: true, today: false } });
  vi.resetModules();
  const restarted = await import('../usage/service');
  const popup = { ...sender, url: 'chrome-extension://fixture/popup.html' };
  const settled = { calls: 1, unsplit: 220, reserved: 0 };
  for (let i = 0; i < 2; i++) {
    await expect(restarted.readUsage(popup, address, 1)).resolves.toMatchObject({ today: settled, page: settled });
  }
});

test.each(['lower limit', 'overspend'])('D32 · %s while host permission is pending prevents an unsent sample', async change => {
  const permission = Promise.withResolvers<boolean>();
  let hold = false;
  const { probe, calls, data, usage } = sampleService('https://model.test/v1', async () => hold || change === 'lower limit' ? permission.promise : true);
  data.dailyTokenLimit = 184;
  const previous = change === 'overspend' ? probe() : undefined;
  await setImmediate();
  hold = true;
  const sample = probe();
  await setImmediate();
  await expect(usage()).resolves.toMatchObject({ today: { reserved: previous ? 184 : 92 } });
  if (previous) {
    calls[0]!(Response.json({ usage: { total_tokens: 93 }, choices: [{ message: { content: '早安' } }] }));
    await expect(previous).resolves.toEqual({ text: '早安' });
  } else data.dailyTokenLimit = 91;
  permission.resolve(true);
  await setImmediate();
  expect(calls).toHaveLength(previous ? 1 : 0);
  await expect(sample).resolves.toEqual({ error: 'dailyLimit' });
  await expect(usage()).resolves.toMatchObject({ today: { reserved: 0 } });
});

test('D21 · lowering concurrency releases unsent reservations and admits them one at a time', async () => {
  const permission = Promise.withResolvers<boolean>();
  const { data, probe, calls, usage } = sampleService('https://model.test/v1', () => permission.promise);
  const requests = [probe(), probe(), probe()];
  await setImmediate();
  await expect(usage()).resolves.toMatchObject({ today: { reserved: 276 } });
  data.cloudConcurrency = 1;
  updateConcurrency({ cloudConcurrency: { oldValue: 3, newValue: 1 } });
  await setImmediate();
  await expect(usage()).resolves.toMatchObject({ today: { reserved: 92 } });
  permission.resolve(true);
  for (let i = 0; i < 3; i++) {
    await setImmediate();
    expect(calls).toHaveLength(i + 1);
    calls[i]!();
  }
  await expect(Promise.all(requests)).resolves.toEqual([{ text: '早安' }, { text: '早安' }, { text: '早安' }]);
  await expect(usage()).resolves.toMatchObject({ today: { reserved: 0, calls: 3 } });
});

test.each(['one bucket', 'combined'])('D30/D39 · %s overflow blocks today but survives a restart and resets tomorrow', async kind => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2030, 0, 1, 12));
  const { calls, probe, sender, data } = sampleService('https://model.test/v1');
  const first = kind === 'one bucket' ? { total_tokens: 1 } : { prompt_tokens: 1, completion_tokens: 0 };
  for (const [index, usage] of [first, { total_tokens: Number.MAX_SAFE_INTEGER }].entries()) {
    const response = probe();
    await setImmediate();
    calls[index]!(Response.json({ usage, choices: [{ message: { content: '早安' } }] }));
    await expect(response).resolves.toEqual({ text: '早安' });
  }
  const stored = JSON.stringify(data.usage);
  expect(stored).not.toContain('9007199254740992');
  vi.resetModules();
  const restarted = await import('../usage/service');
  const request = { address: 'sample', incognito: false, messages: [{ role: 'user', content: 'Hello' }] } as const;
  await expect(restarted.withUsage(request, async () => 'sent')).rejects.toBeInstanceOf(restarted.UsageUnavailable);
  vi.setSystemTime(new Date(2030, 0, 2, 12));
  await expect(restarted.readUsage(sender)).resolves.toMatchObject({ today: { reserved: 0 } });
  await expect(restarted.withUsage(request, async () => 'sent')).resolves.toBe('sent');
  expect(calls).toHaveLength(2);
});

test.each([
  ['limitDay', 'false'], ['dailyTokenLimit', 'wrong'], ['dailyTokenLimit', 0],
  ['dailyTokenLimit', -3], ['dailyTokenLimit', 1.5], ['dailyTokenLimit', Number.MAX_SAFE_INTEGER + 1],
] as const)('D39 · a damaged %s (%s) cannot bypass limits and can be repaired', async (key, value) => {
  const { data, probe, calls } = sampleService('https://model.test/v1');
  data[key] = value;
  const blocked = probe();
  await setImmediate();
  expect(calls).toHaveLength(0);
  await expect(blocked).resolves.toEqual({ error: 'usageStorage' });
  delete data[key];
  const allowed = probe();
  await setImmediate();
  expect(calls).toHaveLength(1);
  calls[0]!();
  await expect(allowed).resolves.toEqual({ text: '早安' });
});
