import { expect, test } from './extension';

test('A01 · first setup and reopening the panel leave the article private and intact', async ({ extension }) => {
  const article = extension.context.pages()[0]!;
  const url = 'https://article.test/';
  const text = 'The entire article stays on the page.';
  await article.route(url, route => route.fulfill({
    contentType: 'text/html',
    body: `<p>${text}</p>`,
  }));
  await article.goto(url);

  const popup = await extension.openPopup(article);
  await expect(popup.getByText('Transhin', { exact: true })).toBeVisible();
  const [settings] = await Promise.all([
    extension.context.waitForEvent('page'),
    popup.waitForEvent('close'),
    popup.getByRole('button', { name: 'Set up a model' }).click(),
  ]);
  await expect(settings.getByRole('navigation')).toBeVisible();
  await expect(settings.getByRole('heading', { name: 'Models', exact: true })).toBeVisible();
  await settings.close();

  const reopened = await extension.openPopup(article);
  await expect(reopened.getByRole('button', { name: 'Set up a model' })).toBeVisible();
  await expect(article.locator('body')).toHaveText(text);
  expect(extension.requests).toEqual([`GET ${url}`]);
});
