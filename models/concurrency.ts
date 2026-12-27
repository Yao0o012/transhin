import { interruptedSlots } from '../usage/service';
import { isLoopback, type ModelRef } from './profile';
import { defaultConcurrency, loadConcurrency, validConcurrency, type Concurrency } from './concurrency-limits';

// One turn per document, FIFO within a document. Rotate by reinserting
// the document at the end of the Map only if another batch is waiting.
type Queue = Map<string, Set<() => void>>;

function next(queue: Queue) {
  const [id, requests] = queue.entries().next().value!;
  const resume = requests.values().next().value!;
  requests.delete(resume);
  queue.delete(id);
  if (requests.size) queue.set(id, requests);
  resume();
}

type Pool = {
  kind: keyof Concurrency;
  limit: number;
  active: number;
  preparing: Set<AbortController>;
  interactive: Queue;
  pages: Queue;
  pageTurn: boolean;
};
const pools = new Map<string, Pool>();

let revision = 0;

function dispatch(pool: Pool) {
  while (pool.active < pool.limit && (pool.pages.size || pool.interactive.size)) {
    // Give the first contested slot to a direct action. If both queues
    // remain busy, the next slot belongs to a page.
    const page = pool.pages.size > 0 && (pool.pageTurn || !pool.interactive.size);
    const queue = page ? pool.pages : pool.interactive;
    pool.pageTurn = !page && pool.pages.size > 0;
    pool.active++;
    next(queue);
  }
}

export function updateConcurrency(changes: Record<string, chrome.storage.StorageChange>) {
  if (!changes.cloudConcurrency && !changes.localConcurrency) return false;
  revision++;
  let raised = false;
  for (const pool of pools.values()) {
    const change = changes[pool.kind + 'Concurrency'];
    if (!change) continue;
    const limit = validConcurrency(change.newValue) ? change.newValue : defaultConcurrency[pool.kind];
    if (limit > pool.limit) raised = true;
    pool.limit = limit;
    // In-flight requests keep their slots. Withdraw only the most recent
    // pending handoffs, before releasing their reservations and requeuing.
    const excess = pool.active - limit;
    if (excess > 0) {
      for (const controller of [...pool.preparing].slice(-excess)) controller.abort();
    }
    dispatch(pool);
  }
  return raised;
}

export type SlotOptions = {
  signal?: AbortSignal;
  waiting?: (queued: boolean) => void;
  documentId?: string;
  prefetch?: boolean;
};

type Admission = {
  queued: boolean;
  modelRevisionKey: string;
  signal: AbortSignal;
  submitted(): void;
};

export async function withTranslationSlot<T>(model: ModelRef, run: (slot: Admission) => Promise<T>, options: SlotOptions = {}): Promise<T> {
  const { signal, waiting } = options;
  signal?.throwIfAborted();
  const key = model.id + ':' + model.revision;
  // Changes applied during the initial storage read supersede its snapshot.
  while (!pools.has(key)) {
    const current = revision;
    const [limits, interrupted] = await Promise.all([loadConcurrency(), interruptedSlots(key)]);
    signal?.throwIfAborted();
    if (current !== revision || pools.has(key)) continue;
    const kind = isLoopback(new URL(model.baseUrl)) ? 'local' : 'cloud';
    const pool: Pool = {
      kind, limit: limits[kind], active: interrupted.length, preparing: new Set(),
      interactive: new Map(), pages: new Map(), pageTurn: false,
    };
    pools.set(key, pool);
    for (const deadline of interrupted) setTimeout(() => release(key, pool), deadline - Date.now());
  }
  const pool = pools.get(key)!;
  const queued = pool.active >= pool.limit;
  if (queued) {
    const queue = options.prefetch ? pool.pages : pool.interactive;
    waiting?.(true);
    await new Promise<void>((resolve, reject) => {
      const id = options.documentId ?? '';
      const requests = queue.get(id) ?? new Set<() => void>();
      function cancel() {
        requests.delete(resume);
        if (!requests.size) queue.delete(id);
        if (!pool.pages.size) pool.pageTurn = false;
        reject(signal?.reason);
      }
      function resume() {
        signal?.removeEventListener('abort', cancel);
        resolve();
      }
      requests.add(resume);
      queue.set(id, requests);
      signal?.addEventListener('abort', cancel, { once: true });
    });
  } else pool.active++;
  const pending = new AbortController();
  const submitted = () => { pool.preparing.delete(pending); };
  pool.preparing.add(pending);
  try {
    signal?.throwIfAborted();
    if (queued) waiting?.(false);
    const result = await run({
      queued, modelRevisionKey: key, submitted,
      signal: signal ? AbortSignal.any([signal, pending.signal]) : pending.signal,
    });
    if (!pending.signal.aborted) return result;
  } catch (error) {
    if (!pending.signal.aborted) throw error;
  } finally {
    submitted();
    release(key, pool);
  }
  return withTranslationSlot(model, run, options);
}

function release(key: string, pool: Pool) {
  pool.active--;
  dispatch(pool);
  if (!pool.active) pools.delete(key);
}
