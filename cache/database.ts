import { cacheEntry, cacheEvictions, validEntry, type CacheSlot, type Entry } from './entry';

const lifetime = 7 * 86_400_000;

// Only the extension worker opens this database. Keep each operation in
// a single transaction and wait for commit before reporting success.
function openCache(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('translation-cache', 2);
    request.onupgradeneeded = event => {
      if (event.oldVersion === 0) request.result.createObjectStore('entries');
      else request.transaction!.objectStore('entries').deleteIndex('bytes');
      request.transaction!.objectStore('entries').createIndex('written', 'written');
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

function result<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

// The worker is the sole writer. Rebuild from actual entries on first use,
// after rollback or if the browser reclaimed data. Retain no translation text.
type Inventory = Map<string, CacheSlot>;
let inventory: Inventory | undefined;

type Remove = (key: IDBValidKey) => void;
type Operation = { store: IDBObjectStore; slots: Inventory; remove: Remove };

async function transaction<T>(
  run: (operation: Operation) => Promise<T>, signal?: AbortSignal, onCleanup?: () => void,
) {
  signal?.throwIfAborted();
  const db = await openCache();
  try {
    // A delayed open can finish after clear or even a full off/on cycle.
    signal?.throwIfAborted();
    const tx = db.transaction('entries', 'readwrite');
    const abort = () => {
      try { tx.abort(); } catch { /* The transaction already committed. */ }
    };
    signal?.addEventListener('abort', abort);
    const committed = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
    try {
      const store = tx.objectStore('entries');
      let cleaned = false;
      function remove(key: IDBValidKey) {
        store.delete(key);
        if (typeof key === 'string') inventory?.delete(key);
        cleaned = true;
      }
      // Wait for our turn in the readwrite transaction before consulting
      // the inventory. Concurrent windows may have filled the last slot.
      const expired = IDBKeyRange.upperBound(Date.now() - lifetime);
      const work = result(store.index('written').getAllKeys(expired)).then(async keys => {
        keys.forEach(remove);
        const count = await result(store.count());
        if (!inventory || inventory.size !== count) {
          inventory = await measure(store, remove);
          cacheEvictions([...inventory.values()])?.forEach(remove);
        }
        return run({ store, slots: inventory, remove });
      });
      const [value] = await Promise.all([work, committed]);
      if (cleaned) onCleanup?.();
      return value;
    } catch (error) {
      // A synchronous put failure does not automatically roll back queued evictions.
      abort();
      inventory = undefined;
      throw error;
    } finally {
      signal?.removeEventListener('abort', abort);
    }
  } finally {
    db.close();
  }
}

function measure(store: IDBObjectStore, remove: Remove) {
  return new Promise<Inventory>((resolve, reject) => {
    const entries: Inventory = new Map();
    const request = store.openCursor();
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return resolve(entries);
      if (typeof cursor.key === 'string' && validEntry(cursor.key, cursor.value)) {
        const { bytes, used } = cursor.value;
        entries.set(cursor.key, { key: cursor.key, bytes, used });
      } else remove(cursor.key);
      cursor.continue();
    };
  });
}

export const clearCache = () => transaction(async ({ store, slots }) => {
  store.clear();
  slots.clear();
});

export function cacheUsage(onCleanup: () => void) {
  return transaction(async ({ slots }) => {
    let bytes = 0;
    for (const entry of slots.values()) bytes += entry.bytes;
    return { count: slots.size, bytes };
  }, undefined, onCleanup);
}

export function readTranslation<T>(
  key: string, decode: (text: string) => T | undefined, signal: AbortSignal, onCleanup: () => void,
) {
  return transaction(async ({ store, remove }) => {
    const record: unknown = await result(store.get(key));
    signal.throwIfAborted();
    if (record === undefined) return;
    if (validEntry(key, record) && Date.now() - record.written < lifetime) {
      const value = decode(record.text);
      if (value !== undefined) return { value, written: record.written };
    }
    remove(key);
  }, signal, onCleanup);
}

function replace({ store, slots, remove }: Operation, key: string, record: Entry) {
  const previous = slots.get(key);
  if (previous?.bytes !== record.bytes) {
    const evicted = cacheEvictions([...slots.values()], key, record.bytes);
    if (!evicted) return;
    evicted.forEach(remove);
  }
  store.put(record, key);
  slots.set(key, { key, used: record.used, bytes: record.bytes });
}

export async function touchTranslation(key: string, written: number, signal: AbortSignal, changed: () => void) {
  const resized = await transaction(async operation => {
    const current: unknown = await result(operation.store.get(key));
    if (!validEntry(key, current) || current.written !== written) return;
    const record = cacheEntry(key, current.text, written, Date.now());
    if (!record) return;
    replace(operation, key, record);
    return current.bytes !== record.bytes;
  }, signal, changed);
  if (resized) changed();
}

export function writeTranslation(key: string, text: string, signal: AbortSignal) {
  return transaction(async operation => {
    const record = cacheEntry(key, text, Date.now());
    if (record) replace(operation, key, record);
  }, signal);
}
