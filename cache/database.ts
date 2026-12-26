import { cacheEntry, type Entry } from './entry';

// Only the extension worker opens this database. Keep each operation in
// a single transaction and wait for commit before reporting success.
function openCache(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('translation-cache', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('entries').createIndex('bytes', 'bytes');
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

async function transaction<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => Promise<T>) {
  const db = await openCache();
  try {
    const tx = db.transaction('entries', mode);
    const committed = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
    const [result] = await Promise.all([run(tx.objectStore('entries')), committed]);
    return result;
  } finally {
    db.close();
  }
}

function measure(store: IDBObjectStore) {
  return new Promise<{ count: number; bytes: number }>((resolve, reject) => {
    let count = 0;
    let bytes = 0;
    const request = store.index('bytes').openKeyCursor();
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return resolve({ count, bytes });
      count++;
      bytes += Number(cursor.key);
      cursor.continue();
    };
  });
}

export const clearCache = () => transaction('readwrite', async store => { store.clear(); });

export const cacheUsage = () => transaction('readonly', measure);

function lookup(store: IDBObjectStore, key: string) {
  return new Promise<Entry | undefined>((resolve, reject) => {
    const read = store.get(key);
    read.onerror = () => reject(read.error);
    read.onsuccess = () => resolve(read.result);
  });
}

export function readTranslation(key: string, valid?: (text: string) => boolean) {
  return transaction('readwrite', async store => {
    const record = await lookup(store, key);
    if (!record) return;
    if (record.version !== 1 || typeof record.text !== 'string'
      || !Number.isSafeInteger(record.written) || Date.now() - record.written >= 7 * 86_400_000
      || (valid && !valid(record.text))) {
      store.delete(key);
      return;
    }
    return record;
  });
}

export function touchTranslation(key: string, written: number) {
  return transaction('readwrite', async store => {
    const current = await lookup(store, key);
    if (current?.written === written) store.put({ ...current, used: Date.now() }, key);
  });
}

export function writeTranslation(key: string, text: string) {
  return transaction('readwrite', async store => {
    const [current, usage] = await Promise.all([lookup(store, key), measure(store)]);
    const record = cacheEntry(key, text, Date.now(), usage.bytes - (current?.bytes ?? 0));
    if (record) store.put(record, key);
  });
}
