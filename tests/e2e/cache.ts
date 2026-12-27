import type { Page } from '@playwright/test';
import type { Extension } from './extension';
import { worker } from './worker';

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

// Hold the browser's next successful cache open before the transaction starts.
// Other opens, including the one for a confirmed clear, continue normally.
export async function delayCache(extension: Extension) {
  return worker(extension).evaluateHandle(() => {
    const open = IDBFactory.prototype.open;
    const gate = { held: false, release() {} };
    IDBFactory.prototype.open = function (name, version) {
      const request = open.call(this, name, version);
      if (name === 'translation-cache') {
        IDBFactory.prototype.open = open;
        request.addEventListener('success', event => {
          event.stopImmediatePropagation();
          gate.held = true;
          gate.release = () => { request.dispatchEvent(new Event('success')); };
        }, { once: true });
      }
      return request;
    };
    return gate;
  });
}
