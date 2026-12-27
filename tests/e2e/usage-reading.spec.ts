import type { Page } from '@playwright/test';
import { expect, test } from './extension';
import { mockTranslations } from './reading';
import { selectionArticle } from './selection';

function today(panel: Page) {
  return panel.getByRole('region', { name: 'Today', exact: true });
}

test('D24/D29 · shared results count once per receiving position and version, even across redraws', async ({ extension }) => {
  const copy = '<article><p>A bright sky.</p></article>';
  const article = await selectionArticle(extension, copy.repeat(2));
  const sent: string[] = [];
  mockTranslations(extension, ({ paragraphs }) => paragraphs.map(({ id, text }) => {
    sent.push(text);
    return { id, text: '明亮的天空。' };
  }));
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await expect(panel.getByText('2 completed')).toBeVisible();
  await expect(today(panel)).toContainText('Paragraphs 2');
  const first = article.locator('article').first();
  await first.evaluate(node => { node.hidden = true; });
  await expect(panel.getByText('1 skipped')).toBeVisible();
  await expect(today(panel)).toContainText('Paragraphs 2');
  await first.evaluate(node => { node.hidden = false; });
  await expect(panel.getByText('2 completed')).toBeVisible();
  await first.locator('p').evaluate(node => { node.lastElementChild!.remove(); });
  await expect(first).toHaveText('A bright sky.明亮的天空。');
  await first.locator('p').evaluate(node => { node.textContent = 'A clear sky.'; });
  await expect(first).toHaveText('A clear sky.明亮的天空。');
  await expect(today(panel)).toContainText('Paragraphs 3');
  await article.evaluate(html => document.body.insertAdjacentHTML('beforeend', html), copy);
  await expect(panel.getByText('3 completed')).toBeVisible();
  await expect(today(panel)).toContainText('Paragraphs 4');
  expect(sent).toEqual(['A bright sky.', 'A clear sky.']);
});
