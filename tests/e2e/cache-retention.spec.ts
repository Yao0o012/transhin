import type { Page } from '@playwright/test';
import { cacheEntries } from './cache';
import { expect, test, type Extension } from './extension';
import { mockTranslations, singleParagraph } from './reading';
import { selectionArticle } from './selection';

test.use({ loadAtStartup: true });

async function setClock(extension: Extension, time: number) {
  const worker = extension.context.serviceWorkers().find(w => w.url().includes(extension.id))!;
  expect(await worker.evaluate(at => {
    Date.now = () => at;
    return Date.now();
  }, time)).toBe(time);
}

async function settings(extension: Extension) {
  const page = await extension.context.newPage();
  await page.goto('chrome-extension://' + extension.id + '/options.html#usage');
  await expect(page.getByRole('checkbox', { name: 'Local translation cache' })).toBeEnabled();
  return page;
}

test('D12 · reopening the cache after restart removes entries at 168 hours even after a recent hit', async ({ extension }) => {
  const source = 'A week across the spring clock change.';
  const html = `<p>${source}</p>`;
  const article = await selectionArticle(extension, html);
  const received: string[] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    const { id, text } = singleParagraph(paragraphs);
    received.push(text);
    return [{ id, text: '译文 ' + received.length }];
  });
  const panel = await extension.openPopup(article);
  const written = Date.parse('2030-03-08T15:00:00-08:00');
  const expiry = Date.parse('2030-03-15T16:00:00-07:00');
  for (const used of [written, expiry - 1]) {
    await setClock(extension, used);
    await panel.getByRole('button', { name: 'Translate this page' }).click();
    await expect(article.locator('p')).toHaveText(source + '译文 1');
    await expect.poll(() => cacheEntries(panel)).toMatchObject([{ value: { written, used } }]);
    await panel.getByRole('button', { name: 'Restore original' }).click();
    await expect(article.locator('p')).toHaveText(source);
  }
  await extension.restart();
  await setClock(extension, expiry);
  const summary = await settings(extension);
  expect(await cacheEntries(summary)).toEqual([]);
  await expect(summary.getByText('0 entries · 0 bytes')).toBeVisible();
  expect(received).toEqual([source]);
  const reopened = extension.context.pages()[0]!;
  await reopened.route('https://reader.test/**', route => route.fulfill({ contentType: 'text/html', body: html }));
  await reopened.goto('https://reader.test/reopened');
  const popup = await extension.openPopup(reopened);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await expect(reopened.locator('p')).toHaveText(source + '译文 2');
  expect(received).toEqual([source, source]);
});

test('D13 · settings explain the storage calculation and early eviction in both languages', async ({ extension }) => {
  const page = await settings(extension);
  await expect(page.getByText(/100,000,000.*UTF-8.*keys and values.*browser.*earlier/i)).toBeVisible();
  await page.getByRole('link', { name: 'Preferences' }).click();
  await page.getByLabel('Interface language').selectOption('zh-CN');
  await page.getByRole('link', { name: '用量与性能' }).click();
  await expect(page.getByText(/100,000,000.*键和值.*UTF-8.*浏览器.*提前回收/)).toBeVisible();
  expect(extension.requests).toEqual([]);
});

test('D13 · counting a mixed cache removes invalid entries while keeping an intact multibyte result', async ({ extension }) => {
  const page = await settings(extension);
  const now = 1_900_000_000_000;
  await setClock(extension, now);
  const valid = { version: 1, text: '私密示例。', written: now, used: now, bytes: 161 };
  await page.evaluate(valid => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('translation-cache');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const store = open.result.transaction('entries', 'readwrite').objectStore('entries');
      store.put(valid, 'a'.repeat(64));
      store.put({ ...valid, version: 0 }, 'b'.repeat(64));
      store.put({ ...valid, bytes: 11 }, 'c'.repeat(64));
      store.put({ ...valid, text: [] }, 'd'.repeat(64));
      store.put({ ...valid, used: null }, 'e'.repeat(64));
      store.put({ ...valid, bytes: undefined }, 'f'.repeat(64));
      store.put({ ...valid, written: valid.written - 604_800_000 }, '0'.repeat(64));
      store.transaction.oncomplete = () => { open.result.close(); resolve(); };
      store.transaction.onabort = () => reject(store.transaction.error);
    };
  }), valid);
  const next = await settings(extension);
  expect(await cacheEntries(next)).toEqual([{ key: 'a'.repeat(64), value: valid }]);
  for (const tab of [page, next]) await expect(tab.getByText('1 entry · 161 bytes')).toBeVisible();
});

// Seed real UTF-8 payloads without sending 100 MB through Playwright's transport.
async function fillCache(page: Page, bytes: number, now: number) {
  await page.evaluate(({ bytes, now }) => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('translation-cache');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const store = open.result.transaction('entries', 'readwrite').objectStore('entries');
      for (let i = 0; i < 10; i++) {
        const key = i.toString().padStart(64, '0');
        const value = { version: 1, text: '', written: now, used: now, bytes: Math.floor(bytes / 10) + (i < bytes % 10 ? 1 : 0) };
        const overhead = JSON.stringify(key).length + JSON.stringify(value).length;
        value.text = 'x'.repeat(value.bytes - overhead);
        store.put(value, key);
      }
      store.transaction.oncomplete = () => { open.result.close(); resolve(); };
      store.transaction.onabort = () => reject(store.transaction.error);
    };
  }), { bytes, now });
}

async function inventory(page: Page) {
  return page.evaluate(() => new Promise<{ bytes: number; rows: Record<string, string> }>((resolve, reject) => {
    const open = indexedDB.open('translation-cache');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const store = open.result.transaction('entries').objectStore('entries');
      const read = store.openCursor();
      const rows: Record<string, string> = {};
      let bytes = 0;
      read.onsuccess = () => {
        const cursor = read.result;
        if (!cursor) return;
        const value = cursor.value;
        const measured = new TextEncoder().encode(JSON.stringify(cursor.key) + JSON.stringify(value)).length;
        if (measured !== value.bytes) reject(new Error('Wrong byte count'));
        bytes += measured;
        rows[String(cursor.key)] = value.text.length < 100 ? value.text : 'filler';
        cursor.continue();
      };
      store.transaction.oncomplete = () => { open.result.close(); resolve({ bytes, rows }); };
      store.transaction.onabort = () => reject(store.transaction.error);
    };
  }));
}

test('D13 · competing same-key writes fit exactly then displace only the cold entry for one extra byte', async ({ extension }) => {
  test.setTimeout(60_000);
  const first = 'First book.';
  const second = 'Second book.';
  const third = 'Third book.';
  const page = await selectionArticle(extension, `<p>${first}</p>`);
  const options = await settings(extension);
  const sent: string[] = [];
  const release = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  mockTranslations(extension, async ({ paragraphs }) => {
    const { id, text } = singleParagraph(paragraphs);
    const call = sent.push(text);
    await release[call - 3]?.promise;
    return [{ id, text: '译文 ' + (call === 4 ? '44' : call) }];
  });
  let now = 1_900_000_000_000;
  async function read(article: Page, source: string, translation: string) {
    await setClock(extension, ++now);
    await article.locator('p').evaluate((p, text) => { p.textContent = text; }, source);
    const panel = await extension.openPopup(article);
    await panel.getByRole('button', { name: 'Translate this page' }).click();
    await expect(article.locator('p')).toHaveText(source + translation);
    await panel.getByRole('button', { name: 'Restore original' }).click();
    await expect(article.locator('p')).toHaveText(source);
    await panel.close();
  }
  await read(page, first, '译文 1');
  await read(page, second, '译文 2');
  await read(page, first, '译文 1');
  await expect.poll(async () => (await cacheEntries(options)).find(row => row.value.text === '译文 1')?.value.used).toBe(now);
  const initial = await cacheEntries(options);
  const hot = String(initial.find(row => row.value.text === '译文 1')!.key);
  const cold = String(initial.find(row => row.value.text === '译文 2')!.key);
  await setClock(extension, ++now);
  await fillCache(options, 99_999_538, now);

  const url = 'https://reader.test/other-window';
  extension.mockModel(url, () => new Response(`<p>${third}</p>`, { headers: { 'Content-Type': 'text/html' } }));
  const [other] = await Promise.all([
    extension.context.waitForEvent('page'),
    options.evaluate(url => chrome.windows.create({ url }), url),
  ]);
  await other.waitForURL(url);
  await page.locator('p').evaluate((p, text) => { p.textContent = text; }, third);
  for (const article of [page, other]) {
    const panel = await extension.openPopup(article);
    await panel.getByRole('button', { name: 'Translate this page' }).click();
    await expect.poll(() => sent.length).toBe(article === page ? 3 : 4);
    await panel.close();
  }
  expect(sent).toEqual([first, second, third, third]);
  release[0]!.resolve();
  await expect(page.locator('p')).toHaveText(third + '译文 3');
  await expect(options.getByText('13 entries · 100000000 bytes')).toBeVisible();
  const full = await inventory(options);
  expect(full.bytes).toBe(100_000_000);
  const shared = Object.keys(full.rows).find(key => full.rows[key] === '译文 3')!;
  expect(shared).toMatch(/^[a-f0-9]{64}$/);
  await setClock(extension, ++now);
  release[1]!.resolve();
  await expect(other.locator('p')).toHaveText(third + '译文 44');
  await expect(options.getByText('12 entries · 99999847 bytes')).toBeVisible();
  await extension.restart();
  await setClock(extension, ++now);
  const summary = await settings(extension);
  await expect(summary.getByText('12 entries · 99999847 bytes')).toBeVisible();
  const retained = await inventory(summary);
  expect(retained.bytes).toBe(99_999_847);
  expect(retained.rows[hot]).toBe('译文 1');
  expect(retained.rows[cold]).toBeUndefined();
  expect(retained.rows[shared]).toBe('译文 44');
  const reopened = extension.context.pages()[0]!;
  await reopened.route('https://reader.test/**', route => route.fulfill({ contentType: 'text/html', body: '<p>Initial book.</p>' }));
  await reopened.goto('https://reader.test/reopened');
  await read(reopened, first, '译文 1');
  await read(reopened, third, '译文 44');
  await read(reopened, second, '译文 5');
  expect(sent).toEqual([first, second, third, third, second]);
});

test('D13/D15 · failure while replacing an evicted entry preserves the existing cache and the new reading', async ({ extension }) => {
  const source = 'Read this even with a full disk.';
  const article = await selectionArticle(extension, `<p>${source}</p>`);
  const options = await settings(extension);
  await fillCache(options, 100_000_000, Date.now());
  const sent: string[] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    const { id, text } = singleParagraph(paragraphs);
    sent.push(text);
    return [{ id, text: '仍然可读。' }];
  });
  const worker = extension.context.serviceWorkers().find(w => w.url().includes(extension.id))!;
  await worker.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      if (this.transaction.db.name === 'translation-cache') throw new DOMException('Disk full', 'QuotaExceededError');
      return put.call(this, value, key);
    };
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await expect(options.getByRole('alert')).toContainText('Could not write to the cache');
  await expect(article.locator('p')).toHaveText(source + '仍然可读。');
  expect((await inventory(options)).bytes).toBe(100_000_000);
  await expect(options.getByText('10 entries · 100000000 bytes')).toBeVisible();
  expect(sent).toEqual([source]);
});

test('D13 · a hit retains the written timestamp and accounts for any change in serialized length', async ({ extension }) => {
  const source = 'A late summer evening.';
  const page = await selectionArticle(extension, `<p>${source}</p>`);
  const options = await settings(extension);
  const received: string[] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    const { id, text } = singleParagraph(paragraphs);
    received.push(text);
    return [{ id, text: '晚夏。' }];
  });
  const panel = await extension.openPopup(page);
  const written = 999_999_999_999;
  for (const [used, bytes] of [[written, 153], [written + 1, 154]] as const) {
    await setClock(extension, used);
    await panel.getByRole('button', { name: 'Translate this page' }).click();
    await expect(page.locator('p')).toHaveText(source + '晚夏。');
    await expect.poll(() => cacheEntries(options)).toMatchObject([{ value: { used, written, bytes } }]);
    await expect(options.getByText(`1 entry · ${bytes} bytes`)).toBeVisible();
    await panel.getByRole('button', { name: 'Restore original' }).click();
  }
  expect(received).toEqual([source]);
});

test('D13 · startup recovers an over-capacity cache and commits simultaneous writes from two windows', async ({ extension }) => {
  test.setTimeout(60_000);
  const article = await selectionArticle(extension, '<p>Warm reading.</p>');
  const options = await settings(extension);
  const sent: string[] = [];
  const release = Promise.withResolvers<void>();
  mockTranslations(extension, async ({ paragraphs }) => {
    const { id, text } = singleParagraph(paragraphs);
    if (text === 'Warm reading.' && sent.length) {
      sent.push(text);
      return [];
    }
    const call = sent.push(text);
    if (call > 1) await release.promise;
    return [{ id, text: '译文 ' + (call === 1 ? 11 : call) }];
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await expect(options.getByText('1 entry · 155 bytes')).toBeVisible();
  await fillCache(options, 99_999_846, Date.now() + 1);
  await extension.restart();
  // Read before the user visits settings. Recovery must precede replay.
  const direct = extension.context.pages()[0]!;
  await direct.route('https://reader.test/**', route => route.fulfill({ contentType: 'text/html', body: '<p>Warm reading.</p>' }));
  await direct.goto('https://reader.test/reopened');
  const retry = await extension.openPopup(direct);
  await retry.getByRole('button', { name: 'Translate this page' }).click();
  await expect.poll(() => sent).toEqual(['Warm reading.', 'Warm reading.']);
  await expect(direct.getByRole('button', { name: 'Retry' })).toBeVisible();
  await retry.close();
  const reopened = await settings(extension);
  await expect(reopened.getByText('10 entries · 99999846 bytes')).toBeVisible();

  const pages: Page[] = [];
  for (const source of ['New page.', 'Other page.']) {
    const url = 'https://reader.test/window-' + pages.length;
    extension.mockModel(url, () => new Response(`<p>${source}</p>`, { headers: { 'Content-Type': 'text/html' } }));
    const [page] = await Promise.all([
      extension.context.waitForEvent('page'),
      reopened.evaluate(url => chrome.windows.create({ url }), url),
    ]);
    await page.waitForURL(url);
    const popup = await extension.openPopup(page);
    await popup.getByRole('button', { name: 'Translate this page' }).click();
    await expect.poll(() => sent.length).toBe(pages.length + 3);
    await popup.close();
    pages.push(page);
  }
  release.resolve();
  await expect(pages[0]!.locator('p')).toHaveText('New page.译文 3');
  await expect(pages[1]!.locator('p')).toHaveText('Other page.译文 4');
  await expect(reopened.getByText('11 entries · 90000169 bytes')).toBeVisible();
  await extension.restart();
  const after = await settings(extension);
  const { rows, bytes } = await inventory(after);
  expect(bytes).toBe(90_000_169);
  expect(Object.values(rows).sort()).toEqual([...Array(9).fill('filler'), '译文 3', '译文 4']);
  expect(sent).toEqual(['Warm reading.', 'Warm reading.', 'New page.', 'Other page.']);
});
