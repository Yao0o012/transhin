import type { Page } from '@playwright/test';
import { cacheEntries } from './cache';
import { expect, test, type Extension } from './extension';
import { customModel } from './models';
import { mockTranslations, singleParagraph, translated } from './reading';
import { readingRequest, selectionArticle, selectionButton, selectionResult } from './selection';

test.use({ loadAtStartup: true });

const source = 'A synthetic example.';
const checkbox = (page: Page) => page.getByRole('checkbox', { name: 'Local translation cache' });

async function settings(extension: Extension) {
  const page = await extension.context.newPage();
  await page.goto('chrome-extension://' + extension.id + '/options.html#usage');
  await expect(checkbox(page)).toBeEnabled();
  return page;
}

async function clear(page: Page, confirm = true) {
  page.once('dialog', dialog => confirm ? dialog.accept() : dialog.dismiss());
  await page.getByRole('button', { name: 'Clear cache' }).click();
}

async function changeCache(page: Page, action: 'off' | 'off/on' | 'clear') {
  await page.bringToFront();
  if (action === 'clear') {
    await clear(page);
    await expect(page.getByText('Cache cleared.')).toBeVisible();
    return;
  }
  await checkbox(page).uncheck();
  await expect(page.getByText('Cache turned off.')).toBeVisible();
  if (action === 'off/on') {
    await checkbox(page).check();
    await expect(page.getByText('Cache turned on.')).toBeVisible();
  }
}

test('D04/D14 · two settings pages reflect accepted results, toggles and confirmed clears', async ({ extension }) => {
  const article = await selectionArticle(extension, `<p>${source}</p>`);
  const first = await settings(extension);
  const second = await settings(extension);
  const received: string[] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    const { id, text } = singleParagraph(paragraphs);
    received.push(text);
    return [{ id, text: '译文。' }];
  });
  await article.bringToFront();
  await extension.shortcut('Y');
  await expect(article.locator('p')).toHaveText(source + '译文。');
  await expect.poll(() => cacheEntries(first)).toHaveLength(1);
  const records = await cacheEntries(first);
  const size = `1 entry · ${records[0]!.value.bytes} bytes`;
  for (const page of [first, second]) await expect(page.getByText(size)).toBeVisible();
  await first.bringToFront();
  await first.getByRole('link', { name: 'Models' }).click();
  extension.mockModel(customModel.baseUrl, async request => {
    received.push((await request.json()).messages[1].content);
    return new Response(null, { status: 401 });
  });
  await first.getByRole('button', { name: 'Test translation' }).click();
  await expect(first.getByRole('alert')).toContainText('API key');
  await first.getByRole('link', { name: 'Usage and performance' }).click();
  await checkbox(first).uncheck();
  await expect(checkbox(second)).not.toBeChecked();
  await expect(second.getByText('Cache turned off.')).toBeVisible();
  const state = (page: Page) => page.evaluate(async () => ({
    settings: await chrome.storage.local.get(),
    restrictions: Object.entries(await chrome.storage.session.get()).filter(([name]) => name.startsWith('restriction:')),
  }));
  const saved = await state(second);
  expect(saved.restrictions).toHaveLength(1);
  expect(saved.settings).toHaveProperty('models');
  expect(saved.settings).toHaveProperty('usage');
  await second.bringToFront();
  await clear(second, false);
  await expect(first.getByText(size)).toBeVisible();
  expect(await cacheEntries(first)).toEqual(records);
  await clear(second);
  for (const page of [first, second]) {
    await expect(page.getByText('Cache cleared.')).toBeVisible();
    await expect(page.getByText('0 entries · 0 bytes')).toBeVisible();
    await expect(checkbox(page)).not.toBeChecked();
  }
  await expect(article.locator('p')).toHaveText(source + '译文。');
  expect(received).toEqual([source, 'Good morning.']);
  expect(await state(second)).toEqual(saved);
  await extension.restart();
  const reopened = await settings(extension);
  await expect(checkbox(reopened)).not.toBeChecked();
  expect(await cacheEntries(reopened)).toEqual([]);
  expect((await state(reopened)).settings).toEqual(saved.settings);
});

const worker = (extension: Extension) => extension.context.serviceWorkers().find(w => w.url().includes(extension.id))!;

// Hold the browser's next successful cache open before the transaction starts.
// Other opens, including the one for a confirmed clear, continue normally.
async function delayCache(extension: Extension) {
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

for (const [mode, change] of [
  ['page', 'off'], ['word', 'clear'], ['translation', 'off/on'],
] as const) {
  test(`D14 · ${change} takes effect during a delayed ${mode} cache write`, async ({ extension }) => {
    const article = await selectionArticle(extension, '<p>A <em>synthetic</em> example.</p>');
    const options = await settings(extension);
    const received: string[] = [];
    let gate: Awaited<ReturnType<typeof delayCache>> | undefined;
    extension.mockModel(customModel.baseUrl, async request => {
      const input = await readingRequest(request);
      const item = 'paragraphs' in input ? singleParagraph(input.paragraphs) : input;
      received.push(item.text);
      if (received.length === 1) gate = await delayCache(extension);
      const text = '结果 ' + received.length;
      return 'paragraphs' in input ? translated([{ id: item.id, text }]) : selectionResult(input, text);
    });
    const result = mode === 'page' ? article.locator('p') : article.getByRole('dialog');
    async function translate() {
      await article.bringToFront();
      if (mode === 'page') await extension.shortcut('Y');
      else {
        await article.locator(mode === 'word' ? 'em' : 'p').selectText();
        await selectionButton(article).click();
      }
    }
    await translate();
    await expect(result).toContainText('结果 1');
    await expect.poll(() => gate?.evaluate(state => state.held)).toBe(true);
    try {
      await changeCache(options, change);
    } finally {
      await gate!.evaluate(state => state.release());
    }
    await article.bringToFront();
    await expect(result).toContainText('结果 1');
    if (mode === 'page') {
      await extension.shortcut('Y');
      await expect(result).toHaveText(source);
    } else {
      await article.keyboard.press('Escape');
      await expect(result).toHaveCount(0);
      await article.mouse.click(2, 2);
    }
    expect(await cacheEntries(options)).toEqual([]);
    if (change === 'off') {
      await checkbox(options).check();
      await expect(options.getByText('Cache turned on.')).toBeVisible();
    }
    await translate();
    await expect(result).toContainText('结果 2');
    expect(received).toEqual(Array(2).fill(mode === 'word' ? 'synthetic' : source));
    await expect.poll(async () => JSON.stringify(await cacheEntries(options))).toContain('结果 2');
  });
}

test('D15 · a failed clear retains the result, tells both pages and allows a retry', async ({ extension }) => {
  const article = await selectionArticle(extension, `<p>${source}</p>`);
  const first = await settings(extension);
  const second = await settings(extension);
  const received: string[] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    const { id, text } = singleParagraph(paragraphs);
    received.push(text);
    return [{ id, text: '已有译文。' }];
  });
  await article.bringToFront();
  await extension.shortcut('Y');
  await expect(article.locator('p')).toHaveText(source + '已有译文。');
  await expect(first.getByText(/1 entry ·/)).toBeVisible();
  const records = await cacheEntries(first);
  await worker(extension).evaluate(() => {
    const clear = IDBObjectStore.prototype.clear;
    IDBObjectStore.prototype.clear = function () {
      const request = clear.call(this);
      if (this.transaction.db.name === 'translation-cache') {
        IDBObjectStore.prototype.clear = clear;
        this.transaction.abort();
      }
      return request;
    };
  });
  await first.bringToFront();
  await clear(first);
  for (const page of [first, second]) {
    await expect(page.getByRole('alert')).toContainText('Could not clear the cache. Try clearing it again.');
    await expect(checkbox(page)).toBeChecked();
    await expect(page.getByText(/1 entry ·/)).toBeVisible();
    await expect(page.getByText('Cache cleared.')).toHaveCount(0);
  }
  expect(await cacheEntries(first)).toEqual(records);
  await clear(first);
  await expect(second.getByText('Cache cleared.')).toBeVisible();
  await expect(first.getByRole('alert')).toHaveCount(0);
  expect(await cacheEntries(first)).toEqual([]);
  expect(received).toEqual([source]);
  await expect(article.locator('p')).toHaveText(source + '已有译文。');
});

test('D15 · a read error falls back once and cannot bypass an exhausted page limit', async ({ extension }) => {
  const article = await selectionArticle(extension, `<p>${source}</p>`);
  const options = await settings(extension);
  const sent: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const input = await readingRequest(request);
    if (!('paragraphs' in input)) throw new Error('Expected a page request');
    const { id, text } = singleParagraph(input.paragraphs);
    sent.push(text);
    const content = JSON.stringify({ translations: [{ id, text: '结果 ' + sent.length }] });
    return Response.json({ usage: { total_tokens: sent.length === 1 ? 10 : 49_990 }, choices: [{ message: { content } }] });
  });
  const panel = await extension.openPopup(article);
  const start = panel.getByRole('button', { name: 'Translate this page' });
  const restore = panel.getByRole('button', { name: 'Restore original' });
  await start.click();
  await expect(article.locator('p')).toHaveText(source + '结果 1');
  await expect(options.getByText(/1 entry ·/)).toBeVisible();
  await restore.click();
  await worker(extension).evaluate(() => {
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (key) {
      if (this.transaction.db.name === 'translation-cache') throw new DOMException('Synthetic', 'UnknownError');
      return get.call(this, key);
    };
  });
  await start.click();
  await expect(article.locator('p')).toHaveText(source + '结果 2');
  await expect(options.getByRole('alert')).toContainText('Could not read the cache. Check browser storage and try again.');
  await restore.click();
  await start.click();
  await expect(panel.getByRole('alert')).toContainText('Page limit');
  await expect(panel.getByRole('region', { name: 'This page' })).toContainText('50000 tokens');
  expect(sent).toEqual([source, source]);
});

test('D15 · an unavailable database keeps the switch usable and cannot report a successful clear', async ({ extension }) => {
  const article = await selectionArticle(extension, `<p>${source}</p>`);
  const options = await settings(extension);
  const sent: string[] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    const { id, text } = singleParagraph(paragraphs);
    sent.push(text);
    return [{ id, text: '仍可阅读。' }];
  });
  const database = await worker(extension).evaluateHandle(() => {
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (name, version) {
      if (name === 'translation-cache') throw new DOMException('Synthetic', 'SecurityError');
      return open.call(this, name, version);
    };
    return { restore() { IDBFactory.prototype.open = open; } };
  });
  await article.bringToFront();
  await extension.shortcut('Y');
  await expect(article.locator('p')).toHaveText(source + '仍可阅读。');
  await options.bringToFront();
  await expect(options.getByText('Cannot open the cache database. Check browser storage and reopen settings.')).toBeVisible();
  await expect(options.getByText(/entries ·/)).toHaveCount(0);
  expect(await options.evaluate(() => chrome.permissions.remove({ origins: ['https://model.test/*'] }))).toBe(true);
  const panel = await extension.openPopup(article);
  await expect(panel.getByRole('button', { name: 'Allow access to model.test' })).toBeVisible();
  await panel.close();
  await options.bringToFront();
  await expect(checkbox(options)).toBeChecked();
  await checkbox(options).uncheck();
  await expect(options.getByText('Cache turned off.')).toBeVisible();
  await clear(options);
  await expect(options.getByText(/Could not clear the cache/)).toBeVisible();
  await expect(options.getByText('Cache cleared.')).toHaveCount(0);
  await database.evaluate(state => state.restore());
  await clear(options);
  await expect(options.getByText('Cache cleared.')).toBeVisible();
  await expect(checkbox(options)).not.toBeChecked();
  await expect(options.getByText('0 entries · 0 bytes')).toBeVisible();
  await expect(article.locator('p')).toHaveText(source + '仍可阅读。');
  expect(sent).toEqual([source]);
});

test('D04 · an older summary still opening the database cannot delay or undo another page’s toggle', async ({ extension }) => {
  const first = await settings(extension);
  const second = await settings(extension);
  const gate = await delayCache(extension);
  await first.reload();
  await expect.poll(() => gate.evaluate(state => state.held)).toBe(true);
  try {
    await second.bringToFront();
    await checkbox(second).uncheck();
    await expect(second.getByText('Cache turned off.')).toBeVisible();
    await expect(first.getByText('Cache turned off.')).toBeVisible();
  } finally {
    await gate.evaluate(state => state.release());
  }
  await expect(checkbox(first)).not.toBeChecked();
  await expect(checkbox(second)).not.toBeChecked();
});

test('D04 · a failed toggle keeps the effective state visible and can be retried', async ({ extension }) => {
  const first = await settings(extension);
  const second = await settings(extension);
  await worker(extension).evaluate(() => {
    const local = chrome.storage.local;
    const set = local.set.bind(local);
    Object.assign(local, { set(values: Record<string, unknown>) {
      if ('cacheEnabled' in values) {
        local.set = set;
        return Promise.reject(new Error('Fixture storage failure'));
      }
      return set(values);
    } });
  });
  await checkbox(second).uncheck();
  for (const page of [first, second]) {
    await expect(page.getByRole('alert')).toContainText('Could not turn off the cache. It remains on. Try again.');
    await expect(checkbox(page)).toBeChecked();
    await expect(checkbox(page)).toBeEnabled();
  }
  await checkbox(second).uncheck();
  await expect(first.getByText('Cache turned off.')).toBeVisible();
  await expect(second.getByRole('alert')).toHaveCount(0);
  await extension.restart();
  await expect(checkbox(await settings(extension))).not.toBeChecked();
});

for (const action of ['off', 'off/on', 'clear'] as const) {
  test(`D14 · ${action} discards a delayed hit and resumes normal checks without waiting for it`, async ({ extension }) => {
    const article = await selectionArticle(extension, `<p>${source}</p>`);
    const options = await settings(extension);
    // Keep the article active in its window throughout the settings change.
    await options.evaluate(async () => {
      const tab = await chrome.tabs.getCurrent();
      await chrome.windows.create({ tabId: tab!.id });
    });
    const sent: string[] = [];
    mockTranslations(extension, ({ paragraphs }) => {
      const { id, text } = singleParagraph(paragraphs);
      sent.push(text);
      return [{ id, text: '结果 ' + sent.length }];
    });
    const panel = await extension.openPopup(article);
    const start = panel.getByRole('button', { name: 'Translate this page' });
    await start.click();
    await expect(article.locator('p')).toHaveText(source + '结果 1');
    await expect(options.getByText(/1 entry ·/)).toBeVisible();
    const before = await cacheEntries(options);
    await panel.getByRole('button', { name: 'Restore original' }).click();
    await expect(article.locator('p')).toHaveText(source);

    // Delay delivery of the actual hit, with the IndexedDB transaction already committed.
    const gate = await worker(extension).evaluateHandle(() => {
      const get = IDBObjectStore.prototype.get;
      const gate = { held: false, release() {} };
      IDBObjectStore.prototype.get = function (key) {
        const request = get.call(this, key);
        if (this.transaction.db.name === 'translation-cache') {
          IDBObjectStore.prototype.get = get;
          request.addEventListener('success', event => {
            event.stopImmediatePropagation();
            gate.held = !!request.result;
            gate.release = () => { request.dispatchEvent(new Event('success')); };
          }, { once: true });
        }
        return request;
      };
      return gate;
    });
    await start.click();
    await expect.poll(() => gate.evaluate(state => state.held)).toBe(true);
    try {
      await changeCache(options, action);
      await article.bringToFront();
      await expect(article.locator('p')).toHaveText(source + '结果 2');
    } finally {
      await gate.evaluate(state => state.release());
    }
    await expect(article.locator('p')).toHaveText(source + '结果 2');
    const current = panel.isClosed() ? await extension.openPopup(article) : panel;
    const usage = current.getByRole('region', { name: 'Today', exact: true });
    await expect(usage).toContainText('Paragraphs 2');
    await expect(usage).toContainText('Cache hits 0 · Queries 2');
    await current.getByRole('button', { name: 'Restore original' }).click();
    await expect(article.locator('p')).toHaveText(source);
    expect(await cacheEntries(options)).toEqual(action === 'clear' ? [] : before);
    expect(sent).toEqual([source, source]);
  });
}
