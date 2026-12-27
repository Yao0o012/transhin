// B10 · Real optional grants and revocations, observed from the panel, article and local model.
// Chrome's activeTab grant is temporary and separate from each model host.
import type { Page } from '@playwright/test';
import { expect, test } from './extension';
import { customModel, notes, openSettings, saveModel } from './models';
import { mockTranslations, singleParagraph, translationRequest } from './reading';
import { selectionRequest, allowModel, selectionArticle, selectionButton, selectionResult } from './selection';

async function revoke(panel: Page, model = customModel) {
  expect(await panel.evaluate(base => chrome.permissions.remove({
    origins: [new URL(base).origin + '/*'],
  }), model.baseUrl)).toBe(true);
}

test('B10/B15 · revocation stops a waiting page before its new paragraph settles, even after a separate grant', async ({ extension }) => {
  const article = await selectionArticle(extension, '<main></main>');
  const sent: string[] = [];
  mockTranslations(extension, ({ paragraphs }) => paragraphs.map(({ id, text }) => {
    sent.push(text);
    return { id, text: 'Received.' };
  }));
  const panel = await extension.openPopup(article);
  const start = panel.getByRole('button', { name: 'Translate this page' });
  await start.click();
  await expect(panel.getByText('Waiting for new text')).toBeVisible();
  await article.locator('main').evaluate(main => { main.innerHTML = '<p>Keep this comment local.</p>'; });
  await expect(panel.getByText('Waiting for text to settle')).toBeVisible();
  await revoke(panel);
  // Chromium remembers the original consent when the extension relinquishes a grant.
  expect(await panel.evaluate(() => chrome.permissions.request({ origins: ['https://model.test/*'] }))).toBe(true);
  await expect(panel.getByRole('alert')).toContainText('model.test');
  await expect(panel.getByRole('heading', { name: 'Stopped' })).toBeVisible();
  await panel.getByRole('button', { name: 'Restore original' }).click();
  await article.locator('p').evaluate(p => { p.textContent = 'Only after another click.'; });
  await start.click();
  await expect(article.getByText('Received.')).toBeVisible();
  expect(sent).toEqual(['Only after another click.']);
});

test('B10 · revoking the independent selection service aborts its request while the page keeps following', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Read <em>this phrase</em> here.</p>');
  const settings = await openSettings(extension, article);
  await settings.getByRole('button', { name: 'Add model' }).click();
  await saveModel(settings, notes);
  await allowModel(extension, settings, notes);
  await settings.getByRole('link', { name: 'Advanced' }).click();
  await settings.getByRole('combobox', { name: 'Selection model' }).selectOption({ label: notes.name });
  const pages: string[] = [];
  const lookups: string[] = [];
  mockTranslations(extension, ({ paragraphs }) => paragraphs.map(({ id, text }) => {
    pages.push(text);
    return { id, text: 'Page: ' + text };
  }));
  const release = Promise.withResolvers<void>();
  let aborted = false;
  extension.mockModel(notes.baseUrl, async request => {
    const input = await selectionRequest(request);
    lookups.push(input.text);
    if (lookups.length === 1) {
      request.signal.addEventListener('abort', () => { aborted = true; });
      await release.promise;
    }
    return selectionResult(input, 'Lookup: ' + input.text);
  });
  await article.bringToFront();
  await extension.shortcut('Y');
  await expect(article.getByText('Page: Read this phrase here.')).toBeVisible();
  await article.locator('em').selectText();
  await selectionButton(article).click();
  try {
    await expect.poll(() => lookups).toEqual(['this phrase']);
    await revoke(settings, notes);
    await expect(article.getByRole('alert')).toContainText(/notes.test.*Settings/);
    await expect.poll(() => aborted).toBe(true);
  } finally {
    release.resolve();
  }
  await article.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<p><b>Next comment.</b></p>'));
  await expect(article.getByText('Page: Next comment.')).toBeVisible();
  await article.keyboard.press('Escape');
  await article.getByText('Next comment.', { exact: true }).selectText();
  await extension.shortcut('U');
  await expect(article.getByRole('alert')).toContainText(/notes.test.*Settings/);
  expect(await settings.evaluate(() => chrome.permissions.request({ origins: ['https://notes.test/*'] }))).toBe(true);
  await expect(article.getByRole('alert')).toContainText('notes.test');
  await extension.shortcut('U');
  await expect(article.getByRole('dialog')).toContainText('Lookup: Next comment.');
  expect(lookups).toEqual(['this phrase', 'Next comment.']);
  expect(pages).toEqual(['Read this phrase here.', 'Next comment.']);
});

test('B10 · visiting the model host grants neither persistent reading nor permission to send it a selection', async ({ extension }) => {
  const settings = await openSettings(extension);
  await saveModel(settings);
  const article = extension.context.pages()[0]!;
  await article.route('https://model.test/story', route => route.fulfill({
    contentType: 'text/html', body: '<p>Local story.</p>',
  }));
  await article.goto('https://model.test/story');
  const sent: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const input = await selectionRequest(request);
    sent.push(input.text);
    return selectionResult(input, 'Translated.');
  });
  await article.bringToFront();
  await article.locator('p').selectText();
  await extension.shortcut('U');
  await expect(article.getByRole('alert')).toContainText('model.test');
  expect(sent).toEqual([]);
  await article.keyboard.press('Escape');
  await settings.bringToFront();
  await settings.getByRole('button', { name: 'Load models' }).click();
  await extension.answerPermission(false);
  await expect(settings.getByRole('alert')).toContainText('model.test');
  await article.bringToFront();
  await article.locator('p').selectText();
  await selectionButton(article).click();
  await expect(article.getByRole('alert')).toContainText('model.test');
  expect(sent).toEqual([]);
  const panel = await extension.openPopup(article);
  const grant = panel.getByRole('button', { name: 'Allow access to model.test' });
  await grant.click();
  await extension.answerPermission(true);
  await expect(grant).toHaveCount(0);
  await panel.close();
  await article.reload();
  await article.locator('p').selectText();
  await expect(selectionButton(article)).toHaveCount(0);
  expect(sent).toEqual([]);
  await extension.shortcut('U');
  await expect(article.getByRole('dialog')).toContainText('Translated.');
  expect(sent).toEqual(['Local story.']);
});

test('B10 · revoking the host in Chromium stops an in-flight page and leaves the selection entry local', async ({ extension }) => {
  const active = ['In flight.', 'Another request.', 'Third request.'];
  const article = await selectionArticle(extension, [...active, 'Queued.'].map(text => `<p>${text}</p>`).join('<hr>'));
  const sent: string[] = [];
  const release = Promise.withResolvers<void>();
  const pending: AbortSignal[] = [];
  mockTranslations(extension, async ({ paragraphs }, request) => {
    const { id, text } = singleParagraph(paragraphs);
    sent.push(text);
    pending.push(request.signal);
    await release.promise;
    return [{ id, text: 'Old result.' }];
  });
  await extension.shortcut('Y');
  try {
    await expect.poll(() => sent).toEqual(active);
    const details = await extension.context.newPage();
    await details.goto('chrome://extensions/?id=' + extension.id);
    // Chrome for Testing 151 reports a button, desktop Chrome 157 a switch.
    const name = /自动允许访问以下网站|Automatically allow/;
    const access = details.getByRole('button', { name }).or(details.getByRole('switch', { name }));
    await access.click();
    await expect.poll(() => pending.map(signal => signal.aborted)).toEqual([true, true, true]);
  } finally {
    release.resolve();
  }
  await article.bringToFront();
  await article.locator('p').first().selectText();
  await selectionButton(article).click();
  await expect(article.getByRole('alert')).toContainText('model.test');
  const panel = await extension.openPopup(article);
  await expect(panel.getByRole('alert')).toContainText('model.test');
  await expect(article.getByText('Old result.')).toHaveCount(0);
  expect(sent).toEqual(active);
});

test('B10 · crossing origins loses temporary page access and requires a fresh invocation', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>First source.</p>');
  await article.route('https://other.test/**', route => route.fulfill({
    contentType: 'text/html', body: '<p>Second source.</p>',
  }));
  const release = Promise.withResolvers<void>();
  const sent: string[] = [];
  let pending: AbortSignal | undefined;
  extension.mockModel(customModel.baseUrl, async request => {
    const input = await selectionRequest(request);
    sent.push(input.text);
    if (sent.length === 1) {
      pending = request.signal;
      await release.promise;
    }
    return selectionResult(input, 'Result: ' + input.text);
  });
  await article.locator('p').selectText();
  await selectionButton(article).click();
  try {
    await expect.poll(() => sent).toEqual(['First source.']);
    await article.goto('https://other.test/next');
    await expect.poll(() => pending?.aborted).toBe(true);
  } finally {
    release.resolve();
  }
  await article.locator('p').selectText();
  await expect(selectionButton(article)).toHaveCount(0);
  await expect(article.getByRole('dialog')).toHaveCount(0);
  expect(sent).toEqual(['First source.']);
  await extension.shortcut('U');
  await expect(article.getByRole('dialog')).toContainText('Result: Second source.');
  expect(sent).toEqual(['First source.', 'Second source.']);
});

for (const exhausted of [false, true]) test(
  'B10/D35 · blocking the site stops the existing reader in the same document' + (exhausted ? ' with a spent page limit' : ''), async ({ extension }) => {
  // Chromium exposes site-wide blocking in the experimental extension menu.
  const flags = extension.context.pages()[0]!;
  await flags.goto('chrome://flags/#extensions-menu-access-control');
  await flags.locator('#extensions-menu-access-control select').first().selectOption({ label: 'Enabled' });
  await extension.restart();
  const article = await selectionArticle(extension, '<main><p>Visible before blocking.</p></main>');
  const sent: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const { id, text } = singleParagraph((await translationRequest(request)).paragraphs);
    sent.push(text);
    const content = JSON.stringify({ translations: [{ id, text: 'Received.' }] });
    return Response.json({ usage: { total_tokens: exhausted ? 50_000 : 50 }, choices: [{ message: { content } }] });
  });
  await extension.shortcut('Y');
  await expect(article.getByText('Received.')).toBeVisible();
  const original = await article.evaluate(() => performance.timeOrigin);
  const sites = await extension.context.newPage();
  await sites.goto('chrome://extensions/sitePermissions');
  const add = sites.getByRole('button', { name: /^(添加|Add)$/ });
  await add.first().click();
  await sites.getByRole('textbox').fill('https://reader.test');
  await add.last().click();
  await expect(sites.getByText('https://reader.test')).toBeVisible();
  await article.bringToFront();
  await article.locator('main').evaluate(main => main.insertAdjacentHTML('beforeend', '<p>Private text.</p>'));
  await article.waitForTimeout(1800);
  await article.locator('p').last().selectText();
  await article.waitForTimeout(250);
  expect(await article.evaluate(() => performance.timeOrigin)).toBe(original);
  expect(sent).toEqual(['Visible before blocking.']);
  await expect(selectionButton(article)).toHaveCount(0);

  await sites.bringToFront();
  await sites.getByRole('main').getByRole('button', { name: '', exact: true }).click();
  await sites.getByRole('menuitem', { name: /移除|删除|Remove/ }).click();
  await expect(sites.getByText('https://reader.test')).toHaveCount(0);
  await article.bringToFront();
  await article.waitForTimeout(1200);
  expect(sent).toEqual(['Visible before blocking.']);
  await expect(selectionButton(article)).toHaveCount(0);
  extension.mockModel(customModel.baseUrl, async request => {
    const input = await selectionRequest(request);
    sent.push(input.text);
    return selectionResult(input, 'Explicit lookup.');
  });
  await extension.shortcut('U');
  await expect(article.getByRole('dialog')).toContainText(exhausted ? 'Page limit' : 'Explicit lookup.');
  expect(await article.evaluate(() => performance.timeOrigin)).toBe(original);
  expect(sent).toEqual(exhausted ? ['Visible before blocking.'] : ['Visible before blocking.', 'Private text.']);
  const panel = await extension.openPopup(article);
  if (exhausted) await expect(panel.getByRole('region', { name: 'This page' })).toContainText('50000 tokens');
  await expect(panel.getByRole('region', { name: 'Today' })).toContainText('Pages 1');
});
