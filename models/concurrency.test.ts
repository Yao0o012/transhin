import { setImmediate } from 'node:timers/promises';
import { afterEach, expect, test, vi } from 'vitest';
import { withTranslationSlot } from './concurrency';
import { handleModels } from './service';
import { readUsage } from '../usage/service';
import type { Profile } from './profile';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function sampleService(baseUrl: string) {
  const profile: Profile = {
    id: crypto.randomUUID(), name: 'Test', provider: 'custom', modelId: 'sample', revision: 1, hasKey: true, baseUrl,
  };
  const sender = { id: 'fixture', url: 'chrome-extension://fixture/options.html' };
  const data: Record<string, unknown> = { models: { profiles: [{ ...profile, apiKey: 'synthetic-key' }] } };
  const session: Record<string, unknown> = {};
  vi.stubGlobal('chrome', {
    windows: { getLastFocused: async () => ({ incognito: false }) },
    runtime: { id: sender.id, getURL: (path: string) => 'chrome-extension://fixture/' + path },
    permissions: { contains: async () => true },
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
        get: async (key: string) => ({ [key]: session[key] }),
        set: async (values: Record<string, unknown>) => { Object.assign(session, values); },
      },
    },
  });
  const calls: Array<() => void> = [];
  vi.stubGlobal('fetch', async (_url: string, { signal }: { signal: AbortSignal }) => new Promise<Response>((resolve, reject) => {
    signal.throwIfAborted();
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    calls.push(() => resolve(Response.json({ choices: [{ message: { content: '早安' } }] })));
  }));
  const probe = () => handleModels({ type: 'model.test', profile }, sender);
  return { probe, calls, profile, usage: () => readUsage(sender) };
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
