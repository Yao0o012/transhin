import type { Page } from '@playwright/test';
import { expect, test } from './extension';
import { addTerm } from './glossary';
import { cacheEntries } from './cache';
import { customModel, openSettings } from './models';
import { mockTranslations } from './reading';
import { selectionArticle, selectionButton, selectionRequest, selectionResult } from './selection';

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
  await first.evaluate(node => { node.setAttribute('hidden', ''); });
  await expect(panel.getByText('1 skipped')).toBeVisible();
  await expect(today(panel)).toContainText('Paragraphs 2');
  await first.evaluate(node => { node.removeAttribute('hidden'); });
  await expect(panel.getByText('2 completed')).toBeVisible();
  await first.locator('p').evaluate(node => { node.lastElementChild!.remove(); });
  await expect(first).toHaveText('A bright sky.明亮的天空。');
  await first.locator('p').evaluate(node => { node.textContent = 'A clear sky.'; });
  await expect(first).toHaveText('A clear sky.明亮的天空。');
  await expect(today(panel)).toContainText('Paragraphs 3');
  await article.evaluate(html => document.body.insertAdjacentHTML('beforeend', html), copy);
  await expect(panel.getByText('3 completed')).toBeVisible();
  await expect(today(panel)).toContainText('Paragraphs 4');
  await expect(today(panel)).toContainText('Cache hits 0 · Queries 2');
  expect(sent).toEqual(['A bright sky.', 'A clear sky.']);
});

test('D09/D29 · a lookup retry stays one cache query, a new lookup can receive the result locally', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Moonlight</p>');
  const sent: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const lookup = await selectionRequest(request);
    sent.push(lookup.text);
    if (sent.length === 1) return new Response(null, { status: 503 });
    return selectionResult(lookup, '月光');
  });
  const lookup = async () => {
    await article.locator('p').selectText();
    await selectionButton(article).click();
    await expect(article.getByRole('dialog')).toContainText('月光');
    return extension.openPopup(article);
  };
  const first = await lookup();
  await expect.poll(async () => (await cacheEntries(first)).length).toBe(1);
  await expect(today(first)).toContainText('Successful selections 1');
  await expect(today(first)).toContainText('Cache hits 0 · Queries 1');
  await first.close();
  await article.keyboard.press('Escape');
  await article.mouse.click(2, 2);
  const second = await lookup();
  await expect(today(second)).toContainText('Successful selections 2');
  await expect(today(second)).toContainText('Cache hits 1 · Queries 2');
  await expect(today(second)).toContainText('Paragraphs 0');
  await expect(today(second)).toContainText('Pages 1');
  expect(sent).toEqual(['Moonlight', 'Moonlight']);
});

test('D14 · panel reflects the cache setting without reading or clearing any records', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Clouds arrive.</p>');
  const first = await extension.openPopup(article);
  await expect(first.getByText('Local cache on', { exact: true })).toBeVisible();
  await expect(today(first)).toContainText('No cache queries');
  await first.close();
  const settings = await openSettings(extension, article);
  await settings.getByRole('link', { name: 'Usage and performance' }).click();
  await settings.getByLabel('Local translation cache').uncheck();
  await expect(settings.getByText('Cache turned off.')).toBeVisible();
  mockTranslations(extension, ({ paragraphs }) => paragraphs.map(({ id }) => ({ id, text: '云来了。' })));
  const panel = await extension.openPopup(article);
  await expect(panel.getByText('Local cache off', { exact: true })).toBeVisible();
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await expect(article.locator('p')).toHaveText('Clouds arrive.云来了。');
  await expect(today(panel)).toContainText('Paragraphs 1');
  await expect(today(panel)).toContainText('No cache queries');
  await expect(today(panel)).toContainText('Model requests 1');
  expect(await cacheEntries(settings)).toEqual([]);
});

test('D29 · retained words and filtered text count nothing until a local translation is displayed', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Sky</p><pre>Skipped.</pre>');
  const settings = await openSettings(extension, article);
  await settings.getByRole('link', { name: 'Glossary' }).click();
  await addTerm(settings, { source: 'Solar wind', translation: '太阳风' });
  await settings.getByRole('button', { name: 'Add term' }).click();
  await settings.getByLabel('Source term').fill('Sky');
  await settings.getByLabel('Always keep original').check();
  await settings.getByRole('button', { name: 'Save term' }).click();
  await expect(settings.getByRole('status')).toHaveText('Term saved');
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await expect(panel.getByText('Waiting for new text')).toBeVisible();
  await expect(today(panel)).toContainText('Pages 0');
  await expect(today(panel)).toContainText('Paragraphs 0');
  await article.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<p>Solar wind</p>'));
  await expect(article.locator('p')).toHaveText(['Sky', 'Solar wind太阳风']);
  await expect(today(panel)).toContainText('Pages 1');
  await expect(today(panel)).toContainText('Paragraphs 1');
  await expect(today(panel)).toContainText('No cache queries');
  expect(extension.requests.filter(item => item.startsWith('POST'))).toEqual([]);
});
