import { expect, test, type Extension } from './extension';
import { customModel, openSettings, saveModel } from './models';
import { mockTranslations, singleParagraph } from './reading';
import { addTerm } from './glossary';
import { addPrompt } from './prompts';
import { selectionArticle } from './selection';
import type { Page } from '@playwright/test';

test('D01 · regular windows start with an empty enabled local cache', async ({ extension }) => {
  const settings = await openSettings(extension);
  await settings.getByRole('link', { name: 'Usage and performance' }).click({ timeout: 3000 });
  await expect(settings.getByRole('checkbox', { name: 'Local translation cache' })).toBeChecked();
  await expect(settings.getByText('7 days · 100 MB')).toBeVisible();
  await expect(settings.getByText('0 entries · 0 bytes')).toBeVisible();
  expect(extension.requests.filter(url => url.startsWith('POST'))).toEqual([]);
});

const source = 'A private example sentence.';
const articleHtml = `<p>${source}</p>`;

test.use({ loadAtStartup: true });

test('D05 · restoring and reopening a new path of the same origin reuses an accepted translation', async ({ extension }) => {
  const article = await selectionArticle(extension, articleHtml);
  const received: string[] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    const { id, text } = singleParagraph(paragraphs);
    received.push(text);
    return [{ id, text: '私密示例。' }];
  });
  const panel = await extension.openPopup(article);
  expect(extension.requests.filter(url => url.startsWith('POST'))).toEqual([]);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await expect(article.locator('p')).toHaveText(source + '私密示例。');
  expect(received).toEqual([source]);
  expect(await article.evaluate(() => typeof chrome.runtime?.sendMessage)).toBe('undefined');
  const access = await panel.evaluate(async () => {
    const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
    const [reader] = await chrome.scripting.executeScript({
      target: { tabId: active!.id! },
      func: async () => {
        const messages = ['cache.summary', 'cache.read', 'cache.clear', 'cache.toggle'];
        return Promise.all(messages.map(async type =>
          !!await chrome.runtime.sendMessage({ type, key: 'f'.repeat(64), enabled: false })));
      },
    });
    return {
      reader: reader?.result,
      panel: !!await chrome.runtime.sendMessage({ type: 'cache.clear' }),
    };
  });
  expect(access).toEqual({ reader: [false, false, false, false], panel: false });
  await panel.getByRole('button', { name: 'Restore original' }).click();
  await expect(article.locator('p')).toHaveText(source);
  await panel.close();
  const settings = await openSettings(extension, article);
  await settings.getByRole('link', { name: 'Usage and performance' }).click();
  const entries = await cacheEntries(settings);
  expect(entries).toEqual([{
    key: expect.stringMatching(/^[0-9a-f]{64}$/),
    value: { version: 1, text: '私密示例。', written: expect.any(Number), used: expect.any(Number), bytes: expect.any(Number) },
  }]);
  const { key, value } = entries[0]!;
  const bytes = Buffer.byteLength(JSON.stringify(key)) + Buffer.byteLength(JSON.stringify(value));
  expect(value.bytes).toBe(bytes);
  await expect(settings.getByText(`1 entry · ${bytes} bytes`)).toBeVisible();
  await article.close();
  await extension.restart();
  const next = extension.context.pages()[0]!;
  await next.route('https://reader.test/**', route => route.fulfill({ contentType: 'text/html', body: articleHtml }));
  await next.goto('https://reader.test/new-path');
  const reopened = await extension.openPopup(next);
  await reopened.getByRole('button', { name: 'Translate this page' }).click();
  await expect(next.locator('p')).toHaveText(source + '私密示例。');
  expect(received).toEqual([source]);
});

async function cacheEntries(settings: Page) {
  return settings.evaluate(() => new Promise<{ key: IDBValidKey; value: { bytes: number; used: number; written: number } }[]>((resolve, reject) => {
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

test('D12 · a hit one millisecond before seven days does not extend validity', async ({ extension }) => {
  const article = await selectionArticle(extension, articleHtml);
  let received = 0;
  mockTranslations(extension, ({ paragraphs }) => {
    return [{ id: singleParagraph(paragraphs).id, text: '译文 ' + ++received }];
  });
  const panel = await extension.openPopup(article);
  const worker = extension.context.serviceWorkers().find(w => w.url().includes(extension.id))!;
  const start = Date.UTC(2030, 2, 8);
  for (const [elapsed, result] of [[0, 1], [604_799_999, 1], [604_800_000, 2]] as const) {
    const now = await worker.evaluate(at => {
      Date.now = () => at;
      return Date.now();
    }, start + elapsed);
    expect(now).toBe(start + elapsed);
    await panel.getByRole('button', { name: 'Translate this page' }).click();
    await expect(article.locator('p')).toHaveText(source + '译文 ' + result);
    expect(received).toBe(result);
    await panel.getByRole('button', { name: 'Restore original' }).click();
    await expect(article.locator('p')).toHaveText(source);
  }
});

test('D14 · disabling retains old entries and task deduplication but allows no cross-task reuse or writes', async ({ extension }) => {
  const article = await selectionArticle(extension, `<article>${articleHtml}</article><article>${articleHtml}</article>`);
  let received = 0;
  mockTranslations(extension, ({ paragraphs }) => {
    return [{ id: singleParagraph(paragraphs).id, text: '译文 ' + ++received }];
  });
  const settings = await extension.context.newPage();
  await settings.goto('chrome-extension://' + extension.id + '/options.html#usage');
  const enabled = settings.getByRole('checkbox', { name: 'Local translation cache' });
  async function read(result: number, calls: number) {
    const panel = await extension.openPopup(article);
    await panel.getByRole('button', { name: 'Translate this page' }).click();
    await expect(article.locator('p')).toHaveText(Array(2).fill(source + '译文 ' + result));
    expect(received).toBe(calls);
    await panel.getByRole('button', { name: 'Restore original' }).click();
    await panel.close();
    await settings.bringToFront();
  }
  await read(1, 1);
  const original = await cacheEntries(settings);
  expect(original).toHaveLength(1);
  await enabled.uncheck();
  await expect(enabled).not.toBeChecked();
  await read(2, 2);
  await read(3, 3);
  expect(await cacheEntries(settings)).toEqual(original);
  await enabled.check();
  await read(1, 3);
});

test('D14 · only a confirmed clear removes data, and the next translation goes to the service', async ({ extension }) => {
  const article = await selectionArticle(extension, articleHtml);
  let received = 0;
  mockTranslations(extension, ({ paragraphs }) => [{ id: singleParagraph(paragraphs).id, text: '译文 ' + ++received }]);
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await expect(article.locator('p')).toHaveText(source + '译文 1');
  await panel.close();
  const settings = await openSettings(extension, article);
  await settings.getByRole('link', { name: 'Usage and performance' }).click();
  const clear = settings.getByRole('button', { name: 'Clear cache' });
  await expect(settings.getByText(/1 entry ·/)).toBeVisible();
  const original = await cacheEntries(settings);
  settings.once('dialog', dialog => dialog.dismiss());
  await clear.click({ timeout: 3000 });
  expect(await cacheEntries(settings)).toEqual(original);
  settings.once('dialog', dialog => dialog.accept());
  await clear.click();
  await expect(settings.getByText('0 entries · 0 bytes')).toBeVisible();
  expect(await cacheEntries(settings)).toEqual([]);
  await expect(article.locator('p')).toHaveText(source + '译文 1');
  const again = await extension.openPopup(article);
  await again.getByRole('button', { name: 'Restore original' }).click();
  await again.getByRole('button', { name: 'Translate this page' }).click();
  await expect(article.locator('p')).toHaveText(source + '译文 2');
  expect(received).toBe(2);
});

async function allowIncognito(extension: Extension) {
  const details = extension.context.pages()[0]!;
  await details.goto('chrome://extensions/?id=' + extension.id);
  // Changing Incognito access reloads the unpacked extension, which requires Developer mode.
  const toggle = (name: RegExp) => details.getByRole('button', { name }).or(details.getByRole('switch', { name }));
  await toggle(/^Developer mode|^开发者模式/).click();
  const permission = toggle(/^Allow in Incognito|^在无痕模式下启用/);
  await permission.click();
  const state = await permission.getAttribute('role') === 'switch' ? 'aria-checked' : 'aria-pressed';
  await expect(permission).toHaveAttribute(state, 'true');
  const browser = await extension.context.browser()!.newBrowserCDPSession();
  await expect.poll(async () => (await browser.send('Extensions.getExtensions')).extensions
    .find(item => item.id === extension.id)?.enabled).toBe(true);
  await browser.detach();
}

test('D40 · only regular rereads refresh a regular entry and Incognito windows always send', async ({ extension }) => {
  await allowIncognito(extension);
  const article = await selectionArticle(extension, articleHtml);
  let received = 0;
  mockTranslations(extension, ({ paragraphs }) => [{ id: singleParagraph(paragraphs).id, text: '译文 ' + ++received }]);
  const settings = await extension.context.newPage();
  await settings.goto('chrome-extension://' + extension.id + '/options.html#usage');
  async function translate(page: Page, answer: number) {
    await page.bringToFront();
    await extension.shortcut('Y');
    await expect(page.locator('p')).toHaveText(source + '译文 ' + answer);
    await extension.shortcut('Y');
    await expect(page.locator('p')).toHaveText(source);
  }
  await translate(article, 1);
  const first = await cacheEntries(settings);
  expect(first).toHaveLength(1);
  await translate(article, 1);
  const warm = await cacheEntries(settings);
  expect(warm[0]!.value.used).toBeGreaterThan(first[0]!.value.used);
  expect(warm[0]!.value.written).toBe(first[0]!.value.written);
  extension.mockModel('https://reader.test', () => new Response(articleHtml, { headers: { 'Content-Type': 'text/html' } }));
  for (const i of [2, 3]) {
    const url = 'https://reader.test/private-' + i;
    const opened = await settings.evaluate(url => chrome.windows.create({ url, incognito: true }), url);
    expect(opened?.incognito).toBe(true);
    await expect.poll(() => extension.context.pages().map(page => page.url())).toContain(url);
    const page = extension.context.pages().find(page => page.url() === url)!;
    await expect(page.locator('p')).toHaveText(source);
    await translate(page, i);
    expect(await cacheEntries(settings)).toEqual(warm);
  }
  expect(received).toBe(3);
});

test('D14 · a reply received after disabling the cache stays visible without creating an entry', async ({ extension }) => {
  const article = await selectionArticle(extension, articleHtml);
  const settings = await extension.context.newPage();
  await settings.goto('chrome-extension://' + extension.id + '/options.html#usage');
  const held = Promise.withResolvers<void>();
  const requests: string[] = [];
  mockTranslations(extension, async ({ paragraphs }) => {
    const { id, text } = singleParagraph(paragraphs);
    requests.push(text);
    await held.promise;
    return [{ id, text: '译文 ' + requests.length }];
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await expect.poll(() => requests).toEqual([source]);
  await panel.close();
  await settings.bringToFront();
  const enabled = settings.getByRole('checkbox', { name: 'Local translation cache' });
  await enabled.uncheck();
  await expect(enabled).toBeEnabled();
  await enabled.check();
  await expect(enabled).toBeEnabled();
  await article.bringToFront();
  held.resolve();
  await expect(article.locator('p')).toHaveText(source + '译文 1');
  const again = await extension.openPopup(article);
  await again.getByRole('button', { name: 'Restore original' }).click();
  expect(await cacheEntries(settings)).toEqual([]);
  await again.getByRole('button', { name: 'Translate this page' }).click();
  await expect(article.locator('p')).toHaveText(source + '译文 2');
  expect(requests).toEqual([source, source]);
});

test('D10 · failed items are not stored and retry skips results obtained in another task', async ({ extension }) => {
  const article = await selectionArticle(extension, articleHtml);
  const received: string[] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    const { id, text } = singleParagraph(paragraphs);
    received.push(text);
    return received.length === 1 ? [] : [{ id, text: '译文 ' + received.length }];
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  const retry = article.getByRole('button', { name: 'Retry' });
  await expect(retry).toBeVisible();
  await panel.close();
  const settings = await openSettings(extension, article);
  await settings.getByRole('link', { name: 'Usage and performance' }).click();
  await expect(settings.getByText('0 entries · 0 bytes')).toBeVisible();
  const other = await extension.context.newPage();
  await other.route('https://reader.test/**', route => route.fulfill({ contentType: 'text/html', body: articleHtml }));
  await other.goto('https://reader.test/other');
  const second = await extension.openPopup(other);
  await second.getByRole('button', { name: 'Translate this page' }).click();
  await expect(other.locator('p')).toHaveText(source + '译文 2');
  await second.close();
  await article.bringToFront();
  await retry.click();
  await expect(article.locator('p')).toHaveText(source + '译文 3');
  expect(received).toEqual([source, source, source]);
  await expect.poll(async () => await cacheEntries(settings)).toMatchObject([{ value: { text: '译文 3' } }]);
});

test('D07 · renaming keeps a hit, changing credentials, model, service or profile isolates the account', async ({ extension }) => {
  test.setTimeout(45_000);
  const article = await selectionArticle(extension, articleHtml);
  const settings = await openSettings(extension, article);
  const accounts: string[][] = [];
  mockTranslations(extension, async ({ paragraphs }, request) => {
    const { model } = await request.json();
    accounts.push([request.url, model, request.headers.get('authorization')!]);
    return [{ id: singleParagraph(paragraphs).id, text: '译文 ' + accounts.length }];
  });
  async function read(expected: number) {
    const panel = await extension.openPopup(article);
    await panel.getByRole('button', { name: 'Translate this page' }).click();
    await expect(article.locator('p')).toHaveText(source + '译文 ' + expected);
    await panel.getByRole('button', { name: 'Restore original' }).click();
    await panel.close();
    await settings.bringToFront();
    expect(accounts).toHaveLength(expected);
  }
  await read(1);
  await settings.getByLabel('Display name').fill('Changed');
  await settings.getByRole('button', { name: 'Save model' }).click();
  await expect(settings.getByText('Model saved', { exact: true })).toBeVisible();
  await read(1);
  await settings.getByLabel('API key', { exact: true }).fill('synthetic-changed-key');
  await settings.getByRole('button', { name: 'Save model' }).click();
  await expect(settings.getByText('Model saved', { exact: true })).toBeVisible();
  await read(2);
  const changed = { ...customModel, name: 'Changed', apiKey: 'synthetic-changed-key', modelId: 'other-model' };
  await saveModel(settings, changed);
  await read(3);
  await saveModel(settings, { ...changed, baseUrl: 'https://model.test/v2' });
  await read(4);
  settings.once('dialog', dialog => dialog.accept());
  await settings.getByRole('button', { name: 'Delete Changed' }).click();
  await expect(settings.getByLabel('Display name')).toHaveValue('');
  await saveModel(settings);
  await read(5);
  const original = 'https://model.test/proxy/v1/chat/completions';
  expect(accounts).toEqual([
    [original, 'example-chat', 'Bearer synthetic-reading-key'],
    [original, 'example-chat', 'Bearer synthetic-changed-key'],
    [original, 'other-model', 'Bearer synthetic-changed-key'],
    ['https://model.test/v2/chat/completions', 'other-model', 'Bearer synthetic-changed-key'],
    [original, 'example-chat', 'Bearer synthetic-reading-key'],
  ]);
});

test('D07 · credentials replaced in flight invalidate the pending result and its cache write', async ({ extension }) => {
  const article = await selectionArticle(extension, articleHtml);
  const settings = await openSettings(extension, article);
  const received: string[] = [];
  const held = Promise.withResolvers<void>();
  mockTranslations(extension, async ({ paragraphs }) => {
    const { id, text } = singleParagraph(paragraphs);
    received.push(text);
    await held.promise;
    return [{ id, text: '旧账户的结果' }];
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await expect.poll(() => received).toEqual([source]);
  await panel.close();
  await settings.bringToFront();
  await settings.getByLabel('API key', { exact: true }).fill('synthetic-replacement');
  await settings.getByRole('button', { name: 'Save model' }).click();
  await expect(settings.getByText('Model saved', { exact: true })).toBeVisible();
  await article.bringToFront();
  held.resolve();
  const reopened = await extension.openPopup(article);
  await expect(reopened.getByRole('alert').filter({ hasText: /changed|retranslate/i })).toBeVisible();
  await expect(article.locator('p')).toHaveText(source);
  expect(await cacheEntries(settings)).toEqual([]);
});

test('D15 · a failed cache write cannot withdraw an accepted translation or cause a resend', async ({ extension }) => {
  const article = await selectionArticle(extension, articleHtml);
  const worker = extension.context.serviceWorkers().find(w => w.url().includes(extension.id))!;
  await worker.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      if (this.transaction.db.name === 'translation-cache') {
        this.transaction.abort();
        throw new DOMException('Full', 'QuotaExceededError');
      }
      return put.call(this, value, key);
    };
  });
  const received: string[] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    const { id, text } = singleParagraph(paragraphs);
    received.push(text);
    return [{ id, text: '仍可阅读。' }];
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await expect(article.locator('p')).toHaveText(source + '仍可阅读。');
  await expect(panel.getByText('1 completed')).toBeVisible();
  await panel.close();
  const settings = await openSettings(extension, article);
  await settings.getByRole('link', { name: 'Usage and performance' }).click();
  await expect(settings.getByText('0 entries · 0 bytes')).toBeVisible();
  expect(await cacheEntries(settings)).toEqual([]);
  await expect(article.locator('p')).toHaveText(source + '仍可阅读。');
  expect(received).toEqual([source]);
});

test('D14 · disabling and clearing restores repeat sends and zero retention', async ({ extension }) => {
  const article = await selectionArticle(extension, articleHtml);
  const settings = await openSettings(extension, article);
  await settings.getByRole('link', { name: 'Usage and performance' }).click();
  await settings.getByRole('checkbox', { name: 'Local translation cache' }).uncheck();
  settings.once('dialog', dialog => dialog.accept());
  const clear = settings.getByRole('button', { name: 'Clear cache' });
  await clear.click();
  await expect(clear).toBeEnabled();
  const received: string[] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    const { id, text } = singleParagraph(paragraphs);
    received.push(text);
    return [{ id, text: '禁止留存' + received.length }];
  });
  const panel = await extension.openPopup(article);
  for (const call of [1, 2]) {
    await panel.getByRole('button', { name: 'Translate this page' }).click();
    await expect(article.locator('p')).toHaveText(source + '禁止留存' + call);
    await panel.getByRole('button', { name: 'Restore original' }).click();
    await expect(article.locator('p')).toHaveText(source);
    expect(await cacheEntries(settings)).toEqual([]);
  }
  expect(received).toEqual([source, source]);
});

test('D10 · a page that loses the only recipient during the request cannot populate the cache', async ({ extension }) => {
  const article = await selectionArticle(extension, articleHtml);
  const held = Promise.withResolvers<void>();
  const received: string[] = [];
  mockTranslations(extension, async ({ paragraphs }) => {
    const { id, text } = singleParagraph(paragraphs);
    received.push(text);
    if (received.length === 1) await held.promise;
    return [{ id, text: text === source ? '不得写入。' : '后续正文。' }];
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await expect.poll(() => received).toEqual([source]);
  await article.locator('p').evaluate(node => node.replaceWith(Object.assign(document.createElement('p'), {
    textContent: 'Subsequent prose.',
  })));
  await expect(panel.getByText('1 skipped')).toBeVisible();
  held.resolve();
  await expect(article.locator('p')).toHaveText('Subsequent prose.后续正文。');
  await panel.close();
  const settings = await openSettings(extension, article);
  await settings.getByRole('link', { name: 'Usage and performance' }).click();
  await expect(settings.getByText(/1 entry ·/)).toBeVisible();
  expect(await cacheEntries(settings)).toMatchObject([{ value: { text: '后续正文。' } }]);
  expect(received).toEqual([source, 'Subsequent prose.']);
});

test('D07 · changing origin, target, style or effective rules isolates otherwise identical prose', async ({ extension }) => {
  test.setTimeout(70_000);
  const article = await selectionArticle(extension, articleHtml);
  const settings = await openSettings(extension, article);
  const sent: string[] = [];
  mockTranslations(extension, ({ target, paragraphs }) => {
    const { id } = singleParagraph(paragraphs);
    sent.push(target);
    return [{ id, text: '译文 ' + sent.length }];
  });
  async function translate(expected: number, change?: (panel: Page) => Promise<void>) {
    const panel = await extension.openPopup(article);
    const calls = sent.length;
    await change?.(panel);
    expect(sent).toHaveLength(calls);
    await panel.getByRole('button', { name: 'Translate this page' }).click();
    await expect(article.locator('p')).toHaveText(source + '译文 ' + expected);
    await panel.getByRole('button', { name: 'Restore original' }).click();
    await panel.close();
    await settings.bringToFront();
  }
  await translate(1);
  for (const [i, url] of ['http://reader.test/prose', 'https://book.test/prose', 'https://reader.test:8443/prose'].entries()) {
    await article.route(url, route => route.fulfill({ contentType: 'text/html', body: articleHtml }));
    await article.goto(url);
    await translate(i + 2);
  }
  await article.goto('https://reader.test/original');
  await settings.getByRole('link', { name: 'Glossary' }).click();
  await addTerm(settings, { source: 'example', translation: '例', target: 'Japanese' });
  await settings.getByRole('link', { name: 'Custom prompts' }).click();
  await addPrompt(settings, 'Guide', 'Prefer formal prose.');
  await translate(1);
  expect(sent).toHaveLength(4);
  await settings.getByRole('button', { name: 'Set as default' }).click();
  await expect(settings.getByText('Default', { exact: true })).toBeVisible();
  await translate(5);
  await settings.getByRole('button', { name: 'Edit Guide' }).click();
  await settings.getByLabel('Prompt text').fill('Prefer direct prose.');
  await settings.getByRole('button', { name: 'Save prompt' }).click();
  await expect(settings.getByRole('status')).toHaveText('Prompt saved');
  await translate(6);
  await settings.getByRole('link', { name: 'Glossary' }).click();
  await addTerm(settings, { source: 'developer', translation: '开发者' });
  await translate(7);
  await translate(8, async panel => {
    await panel.getByRole('combobox', { name: 'Translation style' }).selectOption({ label: 'Technical documentation' });
  });
  await translate(9, async panel => {
    await panel.getByRole('combobox', { name: 'Target language' }).selectOption('Traditional Chinese');
  });
  await translate(10, async panel => {
    await panel.getByRole('combobox', { name: 'Target language' }).selectOption({ label: 'Custom…' });
    await panel.getByRole('textbox', { name: 'Custom language' }).fill('Dutch');
    await panel.getByRole('button', { name: 'Apply' }).click();
  });
  expect(sent).toEqual([...Array(8).fill('Simplified Chinese'), 'Traditional Chinese', 'Dutch']);
});
