import { isLoopback, type ModelRef } from './profile';

export const defaultConcurrency = { cloud: 3, local: 1 };

type Pool = { active: number; waiting: Array<() => void> };
const pools = new Map<string, Pool>();

export type SlotOptions = { signal?: AbortSignal; waiting?: (queued: boolean) => void };

export async function withTranslationSlot<T>(model: ModelRef, run: (queued: boolean) => Promise<T>, options: SlotOptions = {}): Promise<T> {
  const { signal, waiting } = options;
  signal?.throwIfAborted();
  const limit = isLoopback(new URL(model.baseUrl)) ? defaultConcurrency.local : defaultConcurrency.cloud;
  const key = model.id + ':' + model.revision;
  const pool = pools.get(key) ?? { active: 0, waiting: [] };
  pools.set(key, pool);
  const queued = pool.active >= limit;
  if (queued) {
    waiting?.(true);
    await new Promise<void>((resolve, reject) => {
      function cancel() {
        pool.waiting.splice(pool.waiting.indexOf(resume), 1);
        reject(signal?.reason);
      }
      function resume() {
        signal?.removeEventListener('abort', cancel);
        resolve();
      }
      pool.waiting.push(resume);
      signal?.addEventListener('abort', cancel, { once: true });
    });
  } else pool.active++;
  try {
    signal?.throwIfAborted();
    if (queued) waiting?.(false);
    return await run(queued);
  } finally {
    // Hand the slot directly to an existing waiter before admitting new arrivals.
    const next = pool.waiting.shift();
    if (next) next();
    else if (!--pool.active) pools.delete(key);
  }
}
