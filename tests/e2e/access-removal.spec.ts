// B10 · Real optional grants and revocations, observed from the panel, article and local model.
// Chrome's activeTab grant is temporary and separate from each model host.
import type { Page } from '@playwright/test';
import { expect, test } from './extension';
import { customModel, notes, openSettings, saveModel } from './models';
import { mockTranslations } from './reading';
import { allowModel, selectionArticle, selectionButton, selectionResult } from './selection';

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
    const input = JSON.parse((await request.json()).messages[1].content);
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
