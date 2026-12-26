export type Entry = { version: number; text: string; written: number; used: number; bytes: number };

export function cacheEntry(key: string, text: string, now: number, otherBytes: number): Entry | undefined {
  const record = { version: 1, text, written: now, used: now, bytes: 0 };
  const encoder = new TextEncoder();
  // Exclude the placeholder zero. The final size includes its own digits.
  const payload = encoder.encode(JSON.stringify(key)).length + encoder.encode(JSON.stringify(record)).length - 1;
  let size = payload;
  do {
    record.bytes = size;
    size = payload + String(size).length;
  } while (record.bytes !== size);
  if (otherBytes + record.bytes <= 100_000_000) return record;
}
