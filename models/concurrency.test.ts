import { setImmediate } from 'node:timers/promises';
import { afterEach, expect, test, vi } from 'vitest';
import { withTranslationSlot } from './concurrency';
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
    permissions: { contains: permitted },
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
  return { probe, list, calls, profile, usage: () => readUsage(sender) };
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
  await withUsage('sample', false, [{ role: 'user', content: 'Hello.' }], async attempt => {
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
