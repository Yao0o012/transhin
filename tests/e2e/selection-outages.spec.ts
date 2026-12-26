// B24: use real toolbar, selection and Settings actions with a local HTTP model.
// Check visible errors, actual request timing and recipients. No live service or real key.
import { expect, test } from './extension';
import { completion, translated, singleParagraph } from './reading';
import { customModel, notes, openSettings, saveModel } from './models';
import { readingRequest, selectionRequest, allowModel, selectionArticle, selectionButton, selectionResult } from './selection';

test('B24 · a selection retries a timeout and temporary failure twice before offering manual retry', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Look up this phrase.</p>');
  const times: number[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const input = await selectionRequest(request);
    times.push(Date.now());
    if (times.length <= 3) return new Response(null, { status: times.length === 1 ? 504 : 503 });
    return selectionResult(input, 'Recovered.');
  });

  await article.locator('p').selectText();
  await selectionButton(article).click();
  const dialog = article.getByRole('dialog');
  const retry = dialog.getByRole('button', { name: 'Retry' });
  await expect(retry).toBeVisible();
  expect(times).toHaveLength(3);
  expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(500);
  expect(times[2]! - times[1]!).toBeGreaterThanOrEqual(1000);
  await retry.click();
  await expect(dialog).toContainText('Recovered.');
  expect(times).toHaveLength(4);
});

test('B24 · selection, page and sample share deadlines across tabs without spending retries while blocked', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Page text.</p>');
  const other = await extension.context.newPage();
  await other.route('https://second.test/', route => route.fulfill({
    contentType: 'text/html', body: '<p>Selection text.</p>',
  }));
  await other.goto('https://second.test/');
  const panel = await extension.openPopup(other);
  await expect(panel.getByRole('button', { name: 'Translate this page' })).toBeEnabled();
  await panel.close();
  const settings = await openSettings(extension, article);
  const pageTimes: number[] = [];
  const selectionTimes: number[] = [];
  let samples = 0;
  extension.mockModel(customModel.baseUrl, async request => {
    const message = (await request.json()).messages[1].content;
    if (message === 'Good morning.') {
      samples++;
      return new Response(null, { status: 429 });
    }
    const input = JSON.parse(message);
    const times = input.paragraphs ? pageTimes : selectionTimes;
    times.push(Date.now());
    if (times.length === 1) return new Response(null, { status: 429, headers: { 'Retry-After': '3' } });
    if (input.paragraphs) return translated([{ id: singleParagraph(input.paragraphs).id, text: '页面译文。' }]);
    if (times.length === 2) return new Response(null, { status: 503 });
    return selectionResult(input, '划词译文。');
  });

  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await expect(popup.getByText('Waiting to retry')).toBeVisible();
  await popup.close();
  await other.bringToFront();
  await other.locator('p').selectText();
  await selectionButton(other).click();
  const dialog = other.getByRole('dialog');
  await expect(dialog).toContainText('Waiting to retry');
  await expect.poll(() => selectionTimes.length).toBe(1);
  expect(selectionTimes[0]! - pageTimes[0]!).toBeGreaterThanOrEqual(3000);
  await settings.bringToFront();
  await settings.getByRole('button', { name: 'Test translation' }).click();
  await expect(settings.getByRole('alert')).toContainText('Rate limit');
  expect(samples).toBe(0);

  const reopened = await extension.openPopup(article);
  await expect(reopened.getByText('Waiting to retry')).toBeVisible();
  await expect(article.getByText('页面译文。')).toBeVisible();
  expect(pageTimes).toHaveLength(2);
  expect(pageTimes[1]! - selectionTimes[0]!).toBeGreaterThanOrEqual(3000);
  await reopened.close();
  await other.bringToFront();
  await expect(dialog).toContainText('划词译文。');
  expect(selectionTimes).toHaveLength(3);
  expect(selectionTimes[1]! - selectionTimes[0]!).toBeGreaterThanOrEqual(3000);
  expect(selectionTimes[2]! - selectionTimes[1]!).toBeGreaterThanOrEqual(1000);
});

test('B24 · a failed selection stops the same account on an idle page, even after a successful sample', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Page text.</p>');
  const settings = await openSettings(extension, article);
  const other = await extension.context.newPage();
  await other.route('https://second.test/', route => route.fulfill({
    contentType: 'text/html', body: '<p>Selection text.</p>',
  }));
  await other.goto('https://second.test/');
  const panel = await extension.openPopup(other);
  await expect(panel.getByRole('button', { name: 'Translate this page' })).toBeEnabled();
  await panel.close();

  const sent: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const message = (await request.json()).messages[1].content;
    if (message === 'Good morning.') {
      sent.push('sample');
      return completion('早安。');
    }
    const input = JSON.parse(message);
    if (input.paragraphs) {
      const { id, text } = singleParagraph(input.paragraphs);
      sent.push(text);
      return translated([{ id, text: '已完成。' }]);
    }
    sent.push(input.text);
    return Response.json({ error: { message: 'private error ' + customModel.apiKey } }, { status: 401 });
  });

  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await expect(article.getByText('已完成。')).toBeVisible();
  await popup.close();
  await other.bringToFront();
  await other.locator('p').selectText();
  await selectionButton(other).click();
  const dialog = other.getByRole('dialog');
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(dialog).not.toContainText('private error');
  await expect(dialog).not.toContainText(customModel.apiKey);
  await expect(dialog.getByRole('button', { name: 'Retry' })).toHaveCount(0);

  await settings.bringToFront();
  await settings.getByRole('button', { name: 'Test translation' }).click();
  await expect(settings.getByText('早安。')).toBeVisible();
  const reopened = await extension.openPopup(article);
  await article.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<p>New text.</p>'));
  await expect(reopened.getByRole('alert')).toContainText('API key');
  await expect(reopened.getByText('1 completed')).toBeVisible();
  await expect(article.getByText('已完成。')).toBeVisible();
  await expect(dialog.getByRole('alert')).toContainText('API key');
  expect(sent).toEqual(['Page text.', 'Selection text.', 'sample']);
});

test('B24 · an account stop interrupts a waiting selection without blocking an independent lookup', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Page text.</p><p>Other phrase.</p>');
  const release = Promise.withResolvers<void>();
  const sent: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const input = await readingRequest(request);
    sent.push(request.headers.get('authorization')!);
    if ('paragraphs' in input) {
      await release.promise;
      return Response.json({ error: { code: 'insufficient_quota', message: customModel.apiKey } }, { status: 429 });
    }
    return new Response(null, { status: 429, headers: { 'Retry-After': '120' } });
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await expect.poll(() => sent.length).toBe(1);
  await popup.close();
  await article.getByText('Page text.').selectText();
  await selectionButton(article).click();
  const dialog = article.getByRole('dialog');
  await expect(dialog).toContainText('Waiting to retry');
  release.resolve();
  await expect(dialog.getByRole('alert')).toContainText('quota');
  await expect(dialog).not.toContainText(customModel.apiKey);
  const reopened = await extension.openPopup(article);
  await expect(reopened.getByRole('alert')).toContainText('quota');
  await reopened.close();

  const settings = await openSettings(extension, article);
  await settings.getByRole('button', { name: 'Test translation' }).click();
  await expect(settings.getByRole('alert')).toContainText('Rate limit');
  await settings.getByRole('button', { name: 'Add model' }).click();
  await saveModel(settings, notes);
  await allowModel(extension, settings, notes);
  await settings.getByRole('link', { name: 'Advanced' }).click();
  await settings.getByRole('combobox', { name: 'Selection model' }).selectOption({ label: notes.name });
  extension.mockModel(notes.baseUrl, async request => {
    const input = await selectionRequest(request);
    sent.push(request.headers.get('authorization')!);
    return selectionResult(input, 'Independent translation.');
  });
  await article.bringToFront();
  await article.getByText('Other phrase.').selectText();
  await selectionButton(article).click();
  await expect(dialog).toContainText('Independent translation.');
  expect(sent).toEqual(['Bearer synthetic-reading-key', 'Bearer synthetic-reading-key', 'Bearer synthetic-notes-key']);
});

test('B24 · closing a repeatedly throttled selection preserves the longer deadline for the page', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>First text.</p>');
  const release = Promise.withResolvers<void>();
  const page: number[] = [];
  const lookup: number[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const input = await readingRequest(request);
    if ('paragraphs' in input) {
      page.push(Date.now());
      if (page.length === 1) await release.promise;
      return translated([{ id: singleParagraph(input.paragraphs).id, text: '第' + page.length + '段。' }]);
    }
    lookup.push(Date.now());
    return new Response(null, { status: 429 });
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await expect.poll(() => page.length).toBe(1);
  // Keep the first request live while putting the next paragraph on hold.
  // A cloud profile still has room for the lookup on this same account.
  await popup.getByRole('button', { name: 'Pause' }).click();
  await article.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<hr><p>Second text.</p>'));
  await expect(popup.getByText('2 pending')).toBeVisible();
  await popup.close();
  await article.getByText('Second text.').selectText();
  await selectionButton(article).click();
  await expect.poll(() => lookup.length).toBe(2);
  const dialog = article.getByRole('dialog');
  await expect(dialog).toContainText('Waiting to retry');
  await dialog.getByRole('button', { name: 'Close' }).click();
  const resumed = await extension.openPopup(article);
  await resumed.getByRole('button', { name: 'Resume' }).click();
  await expect(resumed.getByText('Waiting to retry')).toBeVisible();
  expect(page).toHaveLength(1);
  release.resolve();
  await expect(article.getByText('第2段。')).toBeVisible();
  expect(page[1]! - lookup[1]!).toBeGreaterThanOrEqual(2000);
  expect(lookup).toHaveLength(2);
  expect(page).toHaveLength(2);
  await expect(dialog).toHaveCount(0);
});

test('B12/B24 · a failed lookup cannot count an unsent paragraph as failed', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Pending text.</p>');
  const sent: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const input = await selectionRequest(request);
    sent.push(input.text);
    return new Response(null, { status: 401 });
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await popup.getByRole('button', { name: 'Pause' }).click();
  await expect(popup.getByText('1 pending')).toBeVisible();
  await popup.close();
  await article.locator('p').selectText();
  await selectionButton(article).click();
  await expect(article.getByRole('dialog')).toContainText('API key');
  const reopened = await extension.openPopup(article);
  await expect(reopened.getByRole('alert')).toContainText('API key');
  await expect(reopened.getByText('0 failed')).toBeVisible();
  await expect(reopened.getByText('1 cancelled')).toBeVisible();
  expect(sent).toEqual(['Pending text.']);
});
