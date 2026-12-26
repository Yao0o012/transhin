import type { Page } from '@playwright/test';

export async function cacheEntries(settings: Page) {
  return settings.evaluate(() => new Promise<{ key: IDBValidKey; value: { text: string; bytes: number; used: number; written: number } }[]>((resolve, reject) => {
    const open = indexedDB.open('translation-cache');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const store = db.transaction('entries').objectStore('entries');
      const keys = store.getAllKeys();
      const values = store.getAll();
      store.transaction.oncomplete = () => {
        db.close();
        resolve(keys.result.map((key, i) => ({ key, value: values.result[i] })));
      };
      store.transaction.onabort = () => reject(store.transaction.error);
    };
  }));
}
