// B10 · Real optional grants and revocations, observed from the panel, article and local model.
// Chrome's activeTab grant is temporary and separate from each model host.
import type { Page } from '@playwright/test';
import { expect, test } from './extension';
import { customModel } from './models';
import { mockTranslations } from './reading';
import { selectionArticle } from './selection';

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
