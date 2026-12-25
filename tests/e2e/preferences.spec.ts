import { expect, test } from './extension';

test.describe('Chinese browser', () => {
  test.use({ locale: 'zh-CN' });

  test('A01 · the first panel and settings follow the browser language', async ({ extension }) => {
    const article = extension.context.pages()[0]!;
    await article.goto('data:text/html,<p>Read this page.</p>');
    const popup = await extension.openPopup(article);
    await expect(popup.getByRole('heading', { name: '双语对照阅读' })).toBeVisible();
    const [settings] = await Promise.all([
      extension.context.waitForEvent('page'),
      popup.getByRole('button', { name: '配置模型' }).click(),
    ]);
    await expect(settings).toHaveTitle('Transhin · 设置');
    await expect(settings.getByRole('heading', { name: '模型', exact: true })).toBeVisible();
    await settings.getByRole('link', { name: '隐私' }).click();
    await expect(settings.getByRole('heading', { name: '本地存储' })).toBeVisible();
    await settings.getByRole('link', { name: '偏好设置' }).click();
    await settings.getByRole('combobox', { name: '界面语言' }).selectOption({ label: 'English' });
    await expect(settings.getByRole('heading', { name: 'Preferences' })).toBeVisible();
  });
});

test('A01 · language overrides survive restart and can revert to the browser', async ({ extension }) => {
  const settings = extension.context.pages()[0]!;
  await settings.goto(`chrome-extension://${extension.id}/options.html`);
  await settings.getByRole('link', { name: 'Preferences' }).click();
  const language = settings.getByRole('combobox', { name: 'Interface language' });
  await language.selectOption({ label: '简体中文' });
  await expect(settings).toHaveTitle('Transhin · 设置');
  await expect(settings.getByRole('heading', { name: '偏好设置' })).toBeVisible();
  const popup = await extension.openPopup(settings);
  await expect(popup.getByRole('button', { name: '配置模型' })).toBeVisible();

  await extension.restart();
  const reopened = await extension.openPopup();
  await expect(reopened.getByRole('button', { name: '配置模型' })).toBeVisible();
  await reopened.close();
  const saved = extension.context.pages()[0]!;
  await saved.goto(`chrome-extension://${extension.id}/options.html#preferences`);
  await saved.getByRole('combobox', { name: '界面语言' }).selectOption({ label: '跟随浏览器' });
  await expect(saved).toHaveTitle('Transhin · Settings');
  const restored = await extension.openPopup(saved);
  await expect(restored.getByRole('button', { name: 'Set up a model' })).toBeVisible();
  expect(extension.requests).toEqual([]);
});

test.describe('Dark system appearance', () => {
  test.use({ colorScheme: 'dark' });

  test('A01 · the default appearance follows changes to system colors', async ({ extension }) => {
    const settings = extension.context.pages()[0]!;
    await settings.goto(`chrome-extension://${extension.id}/options.html#privacy`);
    const text = settings.getByText('Model settings and API keys', { exact: false });
    const canvas = settings.locator('body');
    const colors = () => canvas.evaluate(element => getComputedStyle(element).backgroundColor);
    await expect(text).toBeVisible();
    await expect(canvas).toHaveCSS('background-color', /^rgb\(\d{1,2}, \d{1,2}, \d{1,2}\)$/);
    const dark = await colors();
    const darkText = await text.evaluate(element => getComputedStyle(element).color);
    await settings.emulateMedia({ colorScheme: 'light' });
    await expect(canvas).toHaveCSS('background-color', /^rgb\(2\d\d, 2\d\d, 2\d\d\)$/);
    await expect(text).not.toHaveCSS('color', darkText);
    await settings.emulateMedia({ colorScheme: 'dark' });
    await expect(canvas).toHaveCSS('background-color', dark);

    const popup = await extension.openPopup(settings);
    await expect(popup.locator('body')).toHaveCSS('background-color', dark);
  });
});

test('A01 · theme overrides only affect Transhin and persist across restarts', async ({ extension }) => {
  const article = extension.context.pages()[0]!;
  await article.goto('data:text/html,<body style="background:coral;color:navy">Sample article</body>');
  const settings = await extension.context.newPage();
  await settings.goto(`chrome-extension://${extension.id}/options.html#preferences`);
  const canvas = settings.locator('body');
  await expect(settings.getByRole('radio', { name: 'System' })).toBeChecked();
  const light = await canvas.evaluate(element => getComputedStyle(element).backgroundColor);
  await settings.getByRole('radio', { name: 'Dark' }).check();
  await expect(canvas).not.toHaveCSS('background-color', light);
  const dark = await canvas.evaluate(element => getComputedStyle(element).backgroundColor);
  await settings.emulateMedia({ colorScheme: 'dark' });
  await settings.emulateMedia({ colorScheme: 'light' });
  await expect(canvas).toHaveCSS('background-color', dark);
  await expect(article.locator('body')).toHaveCSS('background-color', 'rgb(255, 127, 80)');
  await expect(article.locator('body')).toHaveCSS('color', 'rgb(0, 0, 128)');
  const popup = await extension.openPopup(article);
  await expect(popup.locator('body')).toHaveCSS('background-color', dark);

  await extension.restart();
  const restored = extension.context.pages()[0]!;
  await restored.goto(`chrome-extension://${extension.id}/options.html#preferences`);
  await expect(restored.getByRole('radio', { name: 'Dark' })).toBeChecked();
  await expect(restored.locator('body')).toHaveCSS('background-color', dark);
  await restored.getByRole('radio', { name: 'Light' }).check();
  await restored.emulateMedia({ colorScheme: 'dark' });
  await expect(restored.locator('body')).toHaveCSS('background-color', light);
  await restored.getByRole('radio', { name: 'System' }).check();
  await expect(restored.locator('body')).toHaveCSS('background-color', dark);
  expect(extension.requests).toEqual([]);
});
