const capacity = 100_000_000;

export type Entry = { version: number; text: string; written: number; used: number; bytes: number };

export function cacheEntry(key: string, text: string, written: number, otherBytes = 0, used = written): Entry | undefined {
  const record = { version: 1, text, written, used, bytes: 0 };
  const encoder = new TextEncoder();
  // Exclude the placeholder zero. The final size includes its own digits.
  const payload = encoder.encode(JSON.stringify(key)).length + encoder.encode(JSON.stringify(record)).length - 1;
  let size = payload;
  do {
    record.bytes = size;
    size = payload + String(size).length;
  } while (record.bytes !== size);
  if (otherBytes + record.bytes <= capacity) return record;
}

export function validEntry(key: IDBValidKey, value: unknown): value is Entry {
  if (typeof key !== 'string' || !/^[0-9a-f]{64}$/.test(key)
    || !value || typeof value !== 'object' || Object.keys(value).length !== 5) return false;
  const entry = value as Partial<Entry>;
  if (entry.version !== 1 || typeof entry.text !== 'string' || !entry.text.trim()
    || !Number.isSafeInteger(entry.written) || !Number.isSafeInteger(entry.used)
    || !Number.isSafeInteger(entry.bytes)) return false;
  const encoder = new TextEncoder();
  return entry.bytes === encoder.encode(JSON.stringify(key)).length + encoder.encode(JSON.stringify(entry)).length;
}

export type CacheSlot = { key: string; used: number; bytes: number };

export function cacheEvictions(entries: CacheSlot[], key?: string, bytes = 0) {
  if (bytes > capacity) return;
  const others = entries.filter(entry => entry.key !== key);
  let total = others.reduce((sum, entry) => sum + entry.bytes, bytes);
  const evicted: string[] = [];
  if (total > capacity) {
    for (const entry of others.sort((a, b) => a.used - b.used)) {
      evicted.push(entry.key);
      total -= entry.bytes;
      if (total <= capacity) break;
    }
  }
  return evicted;
}
