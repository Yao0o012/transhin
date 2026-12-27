import type { Page } from '@playwright/test';
import { cacheEntries } from './cache';
import { allowIncognito, expect, test, type Extension } from './extension';
import { addTerm } from './glossary';
import { customModel, saveModel } from './models';
import { serial, singleParagraph, translationRequest } from './reading';
import { allowModel, readingRequest, selectionButton } from './selection';
import { stopWorker, worker } from './worker';

async function setup(extension: Extension, model = customModel) {
  await allowIncognito(extension);
  const settings = await extension.context.newPage();
  await settings.goto('chrome-extension://' + extension.id + '/options.html');
  expect(await settings.evaluate(() => chrome.extension.isAllowedIncognitoAccess())).toBe(true);
  await saveModel(settings, model);
  await allowModel(extension, settings, model);
  await settings.getByRole('link', { name: 'Usage and performance' }).click();
  async function open(label: string, incognito = true) {
    const url = 'https://reader.test/' + label;
    const opened = await settings.evaluate(args => chrome.windows.create(args), { url, incognito });
    expect(opened?.incognito).toBe(incognito);
    const find = () => extension.context.pages().find(page => page.url() === url);
    await expect.poll(() => !!find()).toBe(true);
    const article = find()!;
    await expect(article.locator('p').first()).toBeVisible();
    return article;
  }
  extension.mockModel('https://reader.test', request => new Response(
    '<p>Read ' + new URL(request.url).pathname.slice(1) + '.</p>', { headers: { 'Content-Type': 'text/html' } }));
  return { settings, open };
}

const today = (panel: Page) => panel.getByRole('region', { name: 'Today', exact: true });
const page = (panel: Page) => panel.getByRole('region', { name: 'This page', exact: true });
const start = (panel: Page) => panel.getByRole('button', { name: 'Translate this page' }).click();
function billed(id: string, total: number, text = '临时译文') {
  const content = JSON.stringify({ translations: [{ id, text }] });
  return Response.json({ usage: { total_tokens: total }, choices: [{ message: { content } }] });
}

test('D38/D40 · two Incognito windows keep a shared daily cap through worker interruption and expiry', async ({ extension }) => {
  const { settings, open } = await setup(extension);
  await settings.getByRole('link', { name: 'Glossary' }).click();
  await addTerm(settings, { source: 'Orchard', translation: '果园' });
  await settings.getByRole('link', { name: 'Usage and performance' }).click();
  const first = await open('First');
  const second = await open('Second');
  const release = Promise.withResolvers<void>();
  const sent: string[] = [];
  let amount = 0;
  extension.mockModel(customModel.baseUrl, async request => {
    const { id, text } = singleParagraph((await translationRequest(request)).paragraphs);
    amount = 2 * Math.ceil(Buffer.byteLength(JSON.stringify((await request.json()).messages)) / 3);
    sent.push(text);
    if (sent.length > 1) await release.promise;
    return billed(id, 321);
  });
  const panel = await extension.openPopup(first);
  await start(panel);
  await expect(page(panel)).toContainText('321 tokens');
  await panel.close();
  try {
    const other = await extension.openPopup(second);
    await expect(today(other)).toContainText('321 tokens');
    await expect(page(other)).toContainText(/^This page0 tokens/);
    await start(other);
    await expect.poll(() => sent).toEqual(['Read First.', 'Read Second.']);
    await expect(today(other)).toContainText('Reserved ' + amount);
    await other.close();
    await settings.getByLabel('Tokens per day').fill(String(321 + amount));
    await settings.getByRole('button', { name: 'Save token limits' }).click();
    await expect(settings.getByText('Token limits saved')).toBeVisible();
    await stopWorker(extension);
    const after = await extension.openPopup(first);
    await expect(today(after)).toContainText('321 tokens');
    await expect(today(after)).toContainText('Reserved ' + amount);
    await expect(today(after)).toContainText('Available 0');
    await expect(page(after)).toContainText('Reserved 0');
    await after.close();
    await second.close();
    await worker(extension).evaluate(() => {
      const now = Date.now;
      Date.now = () => now() + 30_000;
    });
  } finally {
    release.resolve();
  }
  const remaining = await extension.openPopup(first);
  await expect(today(remaining)).toContainText((321 + amount) + ' tokens');
  await expect(today(remaining)).toContainText('Model requests 2');
  await expect(today(remaining)).toContainText('Reserved 0');
  await expect(today(remaining)).toContainText('Available 0');
  await first.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<p>Orchard</p><p>Unsent text.</p>'));
  await expect(remaining.getByRole('alert')).toContainText('Daily limit');
  await expect(first.locator('p')).toHaveText(['Read First.临时译文', 'Orchard果园', 'Unsent text.']);
  await expect(today(settings)).toContainText(/^Today0 tokens/);
  expect(sent).toEqual(['Read First.', 'Read Second.']);
});

test('D40/D41 · closing the last private window erases its session before a buffered reply arrives', async ({ extension }) => {
  const { settings, open } = await setup(extension);
  const logs: string[] = [];
  extension.context.on('console', event => logs.push(event.text()));
  extension.context.on('weberror', event => logs.push(event.error().message));
  const stores = () => settings.evaluate(async () => ({
    local: await chrome.storage.local.get(),
    sync: await chrome.storage.sync.get(),
    web: { ...localStorage, ...sessionStorage },
    databases: await indexedDB.databases(),
    caches: await caches.keys(),
  }));
  const session = () => settings.evaluate(() => chrome.storage.session.get());
  const sent: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const { id, text } = singleParagraph((await translationRequest(request)).paragraphs);
    sent.push(text);
    return text === 'Read Regular.' ? billed(id, 23, '普通译文') : billed(id, 17);
  });
  const normal = await extension.openPopup(await open('Regular', false));
  await start(normal);
  await expect(page(normal)).toContainText('23 tokens');
  await normal.close();
  await expect.poll(() => cacheEntries(settings)).toHaveLength(1);
  const ordinary = await session();
  const persistent = await stores();
  const cache = await cacheEntries(settings);
  const first = await open('PrivateSessionOne');
  const second = await open('PrivateSessionTwo');
  const panel = await extension.openPopup(first);
  await start(panel);
  await expect(page(panel)).toContainText('17 tokens');
  await panel.close();
  await first.close();
  const next = await extension.openPopup(second);
  await expect(today(next)).toContainText('17 tokens');
  const gate = await worker(extension).evaluateHandle(() => {
    const json = Response.prototype.json;
    const ready = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    Response.prototype.json = async function () {
      const data = await json.call(this);
      if (this.url.includes('model.test/')) {
        Response.prototype.json = json;
        ready.resolve();
        await resume.promise;
      }
      return data;
    };
    return { buffered: ready.promise, resume: resume.resolve };
  });
  await start(next);
  await gate.evaluate(state => state.buffered);
  await expect(today(next)).toContainText(/Reserved [1-9]/);
  await next.close();
  expect(JSON.stringify([await stores(), await session(), logs])).not.toMatch(/PrivateSession|临时译文/);
  await second.close();
  await expect.poll(session).toEqual(ordinary);
  await expect(today(settings)).toContainText(/^Today23 tokens/);
  const fresh = await open('PrivateSessionThree');
  const current = await extension.openPopup(fresh);
  await expect(today(current)).toContainText(/^Today0 tokens/);
  await expect(today(current)).toContainText('Reserved 0');
  await gate.evaluate(state => state.resume());
  await start(current);
  await expect(page(current)).toContainText('17 tokens');
  await expect(today(current)).toContainText(/^Today17 tokens/);
  await expect(today(current)).toContainText('Model requests 1');
  await expect(today(settings)).toContainText(/^Today23 tokens/);
  expect(await stores()).toEqual(persistent);
  expect(await cacheEntries(settings)).toEqual(cache);
  expect(sent).toEqual(['Read Regular.', 'Read PrivateSessionOne.', 'Read PrivateSessionTwo.', 'Read PrivateSessionThree.']);
  expect(JSON.stringify([await stores(), await session(), logs])).not.toMatch(/PrivateSession|临时译文/);
});

test('D40 · regular and private totals are separate but one local slot and account stop apply to both', async ({ extension }) => {
  const { settings, open } = await setup(extension, serial.model);
  const normal = await open('Ordinary', false);
  const privatePage = await open('Temporary');
  const held = Promise.withResolvers<void>();
  const sent: string[] = [];
  let active = 0, peak = 0;
  extension.mockModel(serial.model.baseUrl, async request => {
    peak = Math.max(peak, ++active);
    request.signal.addEventListener('abort', () => active--);
    const input = await readingRequest(request);
    if ('paragraphs' in input) {
      const { text, id } = singleParagraph(input.paragraphs);
      sent.push(text);
      await held.promise;
      return billed(id, 23, '普通译文');
    }
    sent.push(input.text);
    return Response.json({ usage: { total_tokens: 17 } }, { status: 401 });
  });
  const panel = await extension.openPopup(normal);
  try {
    await start(panel);
    await expect.poll(() => sent).toEqual(['Read Ordinary.']);
    await panel.close();
    await privatePage.bringToFront();
    await privatePage.locator('p').selectText();
    await extension.shortcut('U');
    await expect(privatePage.getByText('Waiting for a translation slot…')).toBeVisible();
    expect(sent).toEqual(['Read Ordinary.']);
  } finally {
    held.resolve();
  }
  await expect(privatePage.getByRole('dialog')).toContainText('API key');
  await expect(normal.locator('p')).toHaveText('Read Ordinary.普通译文');
  const privatePanel = await extension.openPopup(privatePage);
  await expect(today(privatePanel)).toContainText(/^Today17 tokens/);
  await expect(today(settings)).toContainText(/^Today23 tokens/);
  await expect(privatePanel.getByText(/Incognito.*separately.*exceed.*daily limit/)).toBeVisible();
  await privatePanel.close();
  await privatePage.close();
  await normal.bringToFront();
  await normal.locator('p').evaluate(p => getSelection()!.setBaseAndExtent(p.firstChild!, 0, p.firstChild!, 4));
  await extension.shortcut('U');
  await expect(normal.getByRole('dialog')).toContainText('API key');
  expect(peak).toBe(1);
  expect(sent).toEqual(['Read Ordinary.', 'Read Temporary.']);
  await settings.bringToFront();
  await expect(settings.getByText(/Incognito.*separately.*exceed.*daily limit/)).toBeVisible();
  await settings.getByRole('link', { name: 'Preferences' }).click();
  await settings.getByLabel('Interface language').selectOption('zh-CN');
  await settings.getByRole('link', { name: '用量与性能' }).click();
  await expect(settings.getByText(/无痕.*分开.*超过.*每日上限/)).toBeVisible();
});

test('D05/D09/D10/D40 · two private readers bypass all three regular cache entries and share private totals', async ({ extension }) => {
  test.setTimeout(50_000);
  const { settings, open } = await setup(extension);
  const sentence = 'Read the note.';
  const html = '<article><p>Read the <span>note</span>.</p></article>'.repeat(2);
  extension.mockModel('https://reader.test', () => new Response(html, { headers: { 'Content-Type': 'text/html' } }));
  const sent: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const input = await readingRequest(request);
    if ('paragraphs' in input) {
      const { id, text } = singleParagraph(input.paragraphs);
      sent.push('page ' + text);
      return billed(id, 13, '译文 ' + sent.length);
    }
    const { mode, text, id } = input;
    sent.push(mode + ' ' + text);
    const content = JSON.stringify({ id, mode, text: '选区 ' + sent.length });
    return Response.json({ usage: { total_tokens: mode === 'word' ? 7 : 11 }, choices: [{ message: { content } }] });
  });
  async function lookup(article: Page, selector: string, count: number, shortcut = false) {
    await article.bringToFront();
    await article.locator(selector).first().selectText();
    if (shortcut) await extension.shortcut('U');
    else await selectionButton(article).click();
    await expect(article.getByRole('dialog')).toContainText('选区 ' + count);
    await article.keyboard.press('Escape');
    await expect(article.getByRole('dialog')).toHaveCount(0);
    await article.mouse.click(2, 2);
  }
  async function translate(article: Page, count: number, total: number) {
    const panel = await extension.openPopup(article);
    await start(panel);
    await expect(article.locator('p')).toHaveText(Array(2).fill(sentence + '译文 ' + count));
    await expect(today(panel)).toContainText(new RegExp('^Today' + total + ' tokens'));
    await expect(page(panel)).toContainText(/^This page31 tokens/);
    await expect(page(panel)).toContainText('Successful selections 2');
    await expect(page(panel)).toContainText('Paragraphs 2');
    await expect(page(panel)).toContainText(count === 3 ? 'Cache hits 0 · Queries 3' : 'No cache queries');
    await expect(panel.getByText(count === 3 ? 'Local cache on' : 'Local cache off in Incognito', { exact: true })).toBeVisible();
    await expect(today(panel)).toContainText('Pages ' + (count === 3 ? 1 : 2));
    await panel.close();
  }
  const regular = await open('Ordinary', false);
  await lookup(regular, 'p span', 1, true);
  await lookup(regular, 'p', 2);
  await translate(regular, 3, 31);
  await expect.poll(() => cacheEntries(settings)).toHaveLength(3);
  const cached = await cacheEntries(settings);
  const first = await open('One');
  await lookup(first, 'p span', 4, true);
  const second = await open('Two');
  await lookup(second, 'p', 5, true);
  await lookup(first, 'p', 6);
  await translate(first, 7, 42);
  await first.close();
  await stopWorker(extension);
  await lookup(second, 'p span', 8);
  await translate(second, 9, 62);
  await expect(today(settings)).toContainText(/^Today31 tokens/);
  await expect(today(settings)).toContainText('Model requests 3');
  expect(await cacheEntries(settings)).toEqual(cached);
  const word = 'word note', direct = 'translation ' + sentence, full = 'page ' + sentence;
  expect(sent).toEqual([word, direct, full, word, direct, direct, full, word, full]);
});

test('D38/D40 · immediate reopening after worker suspension drops only the closed private reservation', async ({ extension }) => {
  const { settings, open } = await setup(extension);
  const ordinary = await open('Regular', false);
  const privatePage = await open('Private');
  const release = Promise.withResolvers<void>();
  const sent: string[] = [];
  let normalAmount = 0;
  extension.mockModel(customModel.baseUrl, async request => {
    const { id, text } = singleParagraph((await translationRequest(request)).paragraphs);
    if (text === 'Read Regular.') {
      normalAmount = 2 * Math.ceil(Buffer.byteLength(JSON.stringify((await request.json()).messages)) / 3);
    }
    sent.push(text);
    await release.promise;
    return billed(id, 13);
  });
  try {
    for (const article of [ordinary, privatePage]) {
      const panel = await extension.openPopup(article);
      await start(panel);
      await expect(today(panel)).toContainText(/Reserved [1-9]/);
      await expect(today(panel)).toContainText('Model requests 1');
      await panel.close();
    }
    await expect.poll(() => sent).toEqual(['Read Regular.', 'Read Private.']);
    await stopWorker(extension);
    const url = 'https://reader.test/Reopened';
    await settings.evaluate(async url => {
      const previous = (await chrome.windows.getAll()).find(item => item.incognito)!;
      // remove() may resolve before the window actually closes. Reopen
      // on Chrome's close event without waiting for the worker's cleanup.
      const closed = Promise.withResolvers<void>();
      function removed(id: number) {
        if (id !== previous.id) return;
        chrome.windows.onRemoved.removeListener(removed);
        closed.resolve();
      }
      chrome.windows.onRemoved.addListener(removed);
      await chrome.windows.remove(previous.id!);
      await closed.promise;
      await chrome.windows.create({ url, incognito: true });
    }, url);
    const find = () => extension.context.pages().find(page => page.url() === url);
    await expect.poll(() => !!find()).toBe(true);
    const fresh = await extension.openPopup(find()!);
    for (const scope of [today(fresh), page(fresh)]) {
      await expect(scope).toContainText('Reserved 0');
      await expect(scope).toContainText('Model requests 0');
    }
    await expect(today(settings)).toContainText('Reserved ' + normalAmount);
    await expect(today(settings)).toContainText('Model requests 1');
    expect(sent).toEqual(['Read Regular.', 'Read Private.']);
  } finally {
    release.resolve();
  }
});
