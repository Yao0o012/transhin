import type { Page } from '@playwright/test';
import { expect, test } from './extension';
import { cacheEntries } from './cache';
import { addTerm } from './glossary';
import { selectionArticle } from './selection';
import { customModel, openSettings } from './models';
import { openArticle, serial, translationRequest, type Paragraph } from './reading';

const section = (texts: string[]) => '<section>' + texts.map(text => '<p>' + text + '</p>').join('') + '</section>';
const scopes = (panel: Page) => ['This page', 'Today'].map(name => panel.getByRole('region', { name, exact: true }));

async function saveLimits(settings: Page, page: number, day: number) {
  await settings.getByRole('link', { name: 'Usage and performance' }).click();
  await settings.getByLabel('Tokens per page').fill(String(page));
  await settings.getByLabel('Tokens per day').fill(String(day));
  await settings.getByRole('button', { name: 'Save token limits' }).click();
  await expect(settings.getByText('Token limits saved')).toBeVisible();
}

function translated(paragraphs: Paragraph[], total_tokens: number) {
  const translations = paragraphs.map(({ id, text }) => ({ id, text: '译' + text }));
  return Response.json({ usage: { total_tokens }, choices: [{ message: { content: JSON.stringify({ translations }) } }] });
}

for (const count of [3, 6]) {
  test(`D33 · fit exactly ${count} paragraphs in whole groups, reserve only their messages and resume with just the tail`, async ({ extension }) => {
    const texts = Array.from({ length: 8 }, (_, i) => 'Line ' + i + '.');
    const prefix = texts.slice(0, count);
    // Measure an equally sized request on the wire. Only the excluded tail needs format instructions.
    const article = await serial.openArticle(extension, section(prefix.map(text => text.replace('Line', 'Seed'))));
    const settings = await openSettings(extension, article);
    const calls: { texts: string[]; groups: number[]; amount: number }[] = [];
    const release = Promise.withResolvers<void>();
    extension.mockModel(serial.model.baseUrl, async request => {
      const { paragraphs } = await translationRequest(request);
      const amount = 2 * Math.ceil(Buffer.byteLength(JSON.stringify((await request.json()).messages)) / 3);
      calls.push({ texts: paragraphs.map(p => p.text), groups: paragraphs.map(p => p.group ?? 1), amount });
      if (calls.length === 2) await release.promise;
      return translated(paragraphs, calls.length === 2 ? amount : 10);
    });
    const seed = await extension.openPopup(article);
    await seed.getByRole('button', { name: 'Translate this page' }).click();
    await extension.answerPermission(true);
    await expect(seed.getByText(count + ' completed')).toBeVisible();
    const { amount } = calls[0]!;
    await seed.getByRole('button', { name: 'Restore original' }).click();
    await seed.close();
    await article.evaluate(html => { document.body.innerHTML = html; }, section(texts).replace('Line 7.', '<b>Line 7.</b>'));
    await saveLimits(settings, 10 + amount, 10 + amount);
    const panel = await extension.openPopup(article);
    await panel.getByRole('button', { name: 'Translate this page' }).click();
    try {
      await expect.poll(() => calls[1]).toEqual({
        texts: prefix, groups: count === 3 ? [1, 1, 1] : [1, 1, 1, 2, 2, 2], amount,
      });
      for (const scope of scopes(panel)) {
        await expect(scope).toContainText('Reserved ' + amount);
        await expect(scope).toContainText('Available 0');
      }
    } finally {
      release.resolve();
    }
    await expect(panel.getByRole('alert')).toContainText('Page and daily limits');
    await expect(panel.getByText(count + ' completed')).toBeVisible();
    await expect(panel.getByText((8 - count) + ' pending')).toBeVisible();
    for (const scope of scopes(panel)) {
      await expect(scope).toContainText('Reserved 0');
      await expect(scope).toContainText((10 + amount) + ' tokens');
    }
    await panel.close();
    await settings.bringToFront();
    await saveLimits(settings, 10000, 10000);
    const next = await extension.openPopup(article);
    await expect(next.getByRole('heading', { name: 'Paused' })).toBeVisible();
    expect(calls).toHaveLength(2);
    await next.getByRole('button', { name: 'Resume' }).click();
    await expect(next.getByText('8 completed')).toBeVisible();
    expect(calls.slice(2).map(call => call.texts)).toEqual([texts.slice(count)]);
    await expect(article.locator('p')).toHaveText(texts.map(text => text + '译' + text));
  });
}

test('D33 · another reservation blocks the whole batch but leaves room for the leading group', async ({ extension }) => {
  const texts = Array.from({ length: 9 }, (_, i) => 'Line ' + i + '.');
  const article = await openArticle(extension, section(texts.slice(0, 3)));
  const calls: string[][] = [];
  const release = Promise.withResolvers<void>();
  let amount = 0;
  extension.mockModel(customModel.baseUrl, async request => {
    const { paragraphs } = await translationRequest(request);
    amount = 2 * Math.ceil(Buffer.byteLength(JSON.stringify((await request.json()).messages)) / 3);
    calls.push(paragraphs.map(item => item.text));
    if (calls.length <= 2) await release.promise;
    return translated(paragraphs, 10);
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  try {
    await expect.poll(() => calls).toEqual([texts.slice(0, 3)]);
    const limit = amount * 2;
    await panel.evaluate(pageTokenLimit => chrome.storage.local.set({ pageTokenLimit }), limit);
    await article.evaluate(html => document.body.insertAdjacentHTML('beforeend', html), section(texts.slice(3)));
    await expect.poll(() => calls).toEqual([texts.slice(0, 3), texts.slice(3, 6)]);
    await expect(panel.getByRole('heading', { name: 'Waiting for token settlement' })).toBeVisible();
    for (const scope of scopes(panel)) await expect(scope).toContainText('Reserved ' + limit);
  } finally {
    release.resolve();
  }
  await expect(panel.getByText('9 completed')).toBeVisible();
  expect(calls).toEqual([texts.slice(0, 3), texts.slice(3, 6), texts.slice(6)]);
  for (const scope of scopes(panel)) await expect(scope).toContainText('30 tokens');
});

for (const [page, day, reason] of [
  [100, 100, 'Page and daily limits'], [100, 10000, 'Page limit'], [10000, 100, 'Daily limit'],
] as const) {
  test(`D05/D17/D36 · ${reason} still allow cached, partial, local and equivalent results past a blocked paragraph`, async ({ extension }) => {
    const full = ['Warm up.', 'Read it.', 'Done.'];
    const partial = ['First.', 'Missing.', 'Last.'];
    const long = 'a'.repeat(2001);
    const article = await selectionArticle(extension, section(full) + section(partial), serial.model);
    const settings = await openSettings(extension, article);
    await settings.getByRole('link', { name: 'Glossary' }).click();
    await addTerm(settings, { source: 'Solar wind', translation: '太阳风' });
    const sent: string[][] = [];
    extension.mockModel(serial.model.baseUrl, async request => {
      const { paragraphs } = await translationRequest(request);
      sent.push(paragraphs.map(p => p.text));
      return translated(sent.length === 2 ? paragraphs.filter(p => p.text !== 'Missing.') : paragraphs, 50);
    });
    const seed = await extension.openPopup(article);
    await seed.getByRole('button', { name: 'Translate this page' }).click();
    await expect(seed.getByText('5 completed')).toBeVisible();
    await expect.poll(async () => (await cacheEntries(seed)).length).toBe(5);
    await seed.getByRole('button', { name: 'Restore original' }).click();
    await seed.close();
    await saveLimits(settings, page, day);
    const html = '<style>p{margin:0;font:10px/12px sans-serif;overflow-wrap:anywhere}</style>'
      + section([long]) + section(full) + section(partial) + section(['Solar wind']) + section(partial);
    await article.evaluate(html => { document.body.innerHTML = html; }, html);
    const panel = await extension.openPopup(article);
    await panel.getByRole('button', { name: 'Translate this page' }).click();
    await expect(panel.getByRole('alert')).toContainText(reason);
    const ready = ['First.译First.', 'Missing.', 'Last.译Last.'];
    await expect(article.locator('p')).toHaveText([long, ...full.map(text => text + '译' + text), ...ready, 'Solar wind太阳风', ...ready]);
    await expect(panel.getByText('8 completed')).toBeVisible();
    await expect(panel.getByText('3 pending')).toBeVisible();
    for (const scope of scopes(panel)) {
      await expect(scope).toContainText('Reserved 0');
      await expect(scope).toContainText('100 tokens');
      await expect(scope).toContainText('Model requests 2');
    }
    await panel.close();
    await settings.bringToFront();
    await saveLimits(settings, 10000, 10000);
    const next = await extension.openPopup(article);
    await expect(next.getByRole('heading', { name: 'Paused' })).toBeVisible();
    await article.evaluate(html => document.body.insertAdjacentHTML('beforeend', html), section(full));
    await expect(next.getByText('11 completed')).toBeVisible();
    expect(sent).toEqual([full, partial]);
    if (day === 100 && page === 100) {
      await next.getByRole('button', { name: 'Cancel' }).click();
      await expect(next.getByText('3 cancelled')).toBeVisible();
      await expect(article.locator('p').last()).toHaveText('Done.译Done.');
      await next.getByRole('button', { name: 'Restore original' }).click();
      await expect(article.locator('p').last()).toHaveText('Done.');
      expect(sent).toEqual([full, partial]);
      return;
    }
    await next.getByRole('button', { name: 'Resume' }).click();
    await expect(next.getByText('14 completed')).toBeVisible();
    expect(sent).toEqual([full, partial, [long], ['Missing.']]);
    for (const scope of scopes(next)) {
      await expect(scope).toContainText('Paragraphs 19');
      await expect(scope).toContainText('Cache hits 5 · Queries 13');
    }
  });
}

test('D33 · a one-token shortfall cannot split the first group, skip it or reread unchanged cache misses', async ({ extension }) => {
  const texts = ['Start ' + 'a'.repeat(650), 'Next ' + 'b'.repeat(650), 'End ' + 'c'.repeat(500), 'Small.'];
  const article = await selectionArticle(extension,
    '<style>p{margin:0;font:10px/12px sans-serif;overflow-wrap:anywhere}</style>' + section(texts));
  const settings = await openSettings(extension, article);
  await saveLimits(settings, 1, 10000);
  const sent: string[][] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const { paragraphs } = await translationRequest(request);
    sent.push(paragraphs.map(p => p.text));
    return translated(paragraphs, 10);
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  const alert = panel.getByRole('alert');
  await expect(alert).toContainText('Page limit');
  const required = Number((await alert.innerText()).match(/needs (\d+) tokens/)?.[1]);
  expect(required).toBeGreaterThan(1500);
  await panel.close();
  await settings.bringToFront();
  await saveLimits(settings, required - 1, 10000);
  const worker = extension.context.serviceWorkers().find(w => w.url().includes(extension.id))!;
  const misses = await worker.evaluateHandle(() => {
    const keys: string[] = [];
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (key) {
      const request = get.call(this, key);
      if (this.transaction.db.name === 'translation-cache' && typeof key === 'string') {
        request.addEventListener('success', () => { if (!request.result) keys.push(key); });
      }
      return request;
    };
    return keys;
  });
  const next = await extension.openPopup(article);
  await next.getByRole('button', { name: 'Resume' }).click();
  await expect(next.getByRole('alert')).toContainText('needs ' + required + ' tokens');
  await expect(next.getByText('4 pending')).toBeVisible();
  for (const scope of scopes(next)) await expect(scope).toContainText('Reserved 0');
  await expect(scopes(next)[0]!).toContainText('Available ' + (required - 1));
  expect(sent).toEqual([]);
  expect(await misses.evaluate(keys => [keys.length, new Set(keys).size])).toEqual([4, 4]);
  await expect(scopes(next)[1]!).toContainText('Pages 0');
  await expect(scopes(next)[1]!).toContainText('Cache hits 0 · Queries 4');
});

for (const action of ['resume', 'revoke']) {
  test(`D36 · manual pause takes priority, then ${action} during a pending local permission check`, async ({ extension }) => {
    const article = await selectionArticle(extension, '<main></main>', serial.model);
    const settings = await openSettings(extension, article);
    await settings.getByRole('link', { name: 'Glossary' }).click();
    await addTerm(settings, { source: 'Solar wind', translation: '太阳风' });
    await saveLimits(settings, 1, 10000);
    const sent: string[][] = [];
    extension.mockModel(serial.model.baseUrl, async request => {
      const { paragraphs } = await translationRequest(request);
      sent.push(paragraphs.map(item => item.text));
      return translated(paragraphs, 10);
    });
    const panel = await extension.openPopup(article);
    await panel.getByRole('button', { name: 'Translate this page' }).click();
    await panel.getByRole('button', { name: 'Pause', exact: true }).click();
    await article.locator('main').evaluate(node => { node.innerHTML = '<p>Blocked.</p><hr><p>Solar wind</p>'; });
    await expect(panel.getByText('2 pending')).toBeVisible();
    await expect(article.locator('p')).toHaveText(['Blocked.', 'Solar wind']);
    await panel.getByRole('button', { name: 'Resume' }).click();
    await expect(panel.getByRole('alert')).toContainText('Page limit');
    await expect(article.locator('p').last()).toHaveText('Solar wind太阳风');
    // Delay one real Chrome permission response for a newly stable local candidate.
    const worker = extension.context.serviceWorkers().find(w => w.url().includes(extension.id))!;
    const gate = await worker.evaluateHandle(() => {
      const contains = chrome.permissions.contains.bind(chrome.permissions);
      const hold = Promise.withResolvers<void>();
      const state = { entered: false, release: hold.resolve };
      chrome.permissions.contains = (async (permissions: chrome.permissions.Permissions) => {
        const permitted = await contains(permissions);
        if (!state.entered) {
          state.entered = true;
          await hold.promise;
        }
        return permitted;
      }) as typeof chrome.permissions.contains;
      return state;
    });
    try {
      await article.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<section><p>Solar wind</p></section>'));
      await expect.poll(() => gate.evaluate(state => state.entered)).toBe(true);
      await panel.evaluate(() => chrome.storage.local.set({ limitPage: false }));
      expect(sent).toEqual([]);
      if (action === 'resume') {
        await panel.getByRole('button', { name: 'Resume' }).click();
        await expect(panel.getByText('3 completed')).toBeVisible();
      } else {
        expect(await panel.evaluate(() => chrome.permissions.remove({ origins: ['https://localhost/*'] }))).toBe(true);
        await expect(panel.getByRole('heading', { name: 'Stopped' })).toBeVisible();
      }
    } finally {
      await gate.evaluate(state => state.release());
    }
    await expect(article.locator('p').last()).toHaveText(action === 'resume' ? 'Solar wind太阳风' : 'Solar wind');
    expect(sent).toEqual(action === 'resume' ? [['Blocked.']] : []);
  });
}
