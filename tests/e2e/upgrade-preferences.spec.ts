import { expect, test } from './extension';
import { customModel, openSettings, saveModel } from './models';
import { mockTranslations } from './reading';

test('B08 · two settings pages migrate v0.1 preferences once and retain them after restart', async ({ extension }) => {
  // Seed the v0.1 extension origin before opening either of the new UI pages.
  const origin = 'chrome-extension://' + extension.id;
  const first = extension.context.pages()[0]!;
  await first.goto(origin + '/manifest.json');
  await first.evaluate(() => {
    localStorage.setItem('interfaceLanguage', 'zh-CN');
    localStorage.setItem('theme', 'dark');
    localStorage.setItem('target', 'Icelandic');
  });
  const second = await extension.context.newPage();
  const url = origin + '/options.html#preferences';
  await Promise.all([first.goto(url), second.goto(url)]);
  for (const page of [first, second]) {
    await expect(page.getByRole('textbox', { name: '自定义语言' })).toHaveValue('Icelandic');
    await expect(page.getByRole('radio', { name: '深色' })).toBeChecked();
  }
  await first.getByRole('combobox', { name: '界面语言' }).selectOption('en');
  await expect(second.getByRole('heading', { name: 'Preferences' })).toBeVisible();
  await second.getByRole('radio', { name: 'Light' }).check();
  await expect(first.getByRole('radio', { name: 'Light' })).toBeChecked();

  // The migrated profile must remain usable without the old origin data.
  await second.evaluate(() => localStorage.clear());
  await extension.restart();
  const settings = extension.context.pages()[0]!;
  await settings.goto(url);
  await expect(settings.getByRole('textbox', { name: 'Custom language' })).toHaveValue('Icelandic');
  await expect(settings.getByRole('combobox', { name: 'Interface language' })).toHaveValue('en');
  await expect(settings.getByRole('radio', { name: 'Light' })).toBeChecked();
  expect(extension.requests).toEqual([]);
});

test.describe('Saved preferences', () => {
  test.use({ upgradeFrom: process.env.TRANSHIN_UPGRADE_FROM ?? '' });

  test('B08 · the panel retains the saved account and custom target across restarts and document choices', async ({ extension }) => {
    const settings = await openSettings(extension);
    await saveModel(settings);
    await settings.getByRole('link', { name: 'Preferences' }).click();
    await settings.getByRole('combobox', { name: 'Default target language' }).selectOption({ label: 'Custom…' });
    await settings.getByRole('textbox', { name: 'Custom language' }).fill('Icelandic');
    await settings.getByRole('button', { name: 'Apply' }).click();
    await settings.getByRole('radio', { name: 'Dark' }).check();
    await settings.getByRole('combobox', { name: 'Interface language' }).selectOption('zh-CN');
    await expect(settings.getByRole('heading', { name: '偏好设置' })).toBeVisible();
    const dark = await settings.locator('body').evaluate(body => getComputedStyle(body).backgroundColor);

    await extension.restart();
    const popup = await extension.openPopup();
    await expect(popup.getByRole('textbox', { name: '自定义语言' })).toHaveValue('Icelandic');
    await expect(popup.locator('body')).toHaveCSS('background-color', dark);
    await popup.close();
    const migrated = extension.context.pages()[0]!;
    await migrated.goto('chrome-extension://' + extension.id + '/options.html#preferences');
    await expect(migrated.getByRole('radio', { name: '深色' })).toBeChecked();
    await migrated.getByRole('radio', { name: '浅色' }).check();
    await migrated.getByRole('combobox', { name: '界面语言' }).selectOption('browser');
    await expect(migrated.getByRole('heading', { name: 'Preferences' })).toBeVisible();
    expect(extension.requests).toEqual([]);

    await extension.restart();
    const sent: string[][] = [];
    mockTranslations(extension, async ({ target, paragraphs }, request) => {
      sent.push([request.url, (await request.json()).model, request.headers.get('authorization')!, target]);
      return paragraphs.map(({ id, text }) => ({ id, text: target + ' / ' + text }));
    });
    const first = extension.context.pages()[0]!;
    const second = await extension.context.newPage();
    const choices = [[first, 'Japanese'], [second, 'French']] as const;
    for (const [page, temporary] of choices) {
      await page.route('https://reader.test/**', route => route.fulfill({ contentType: 'text/html', body: '<p>Another morning.</p>' }));
      await page.goto('https://reader.test/' + temporary);
      const panel = await extension.openPopup(page);
      await expect(panel.getByRole('textbox', { name: 'Custom language' })).toHaveValue('Icelandic');
      await expect(panel.locator('body')).not.toHaveCSS('background-color', dark);
      if (page === first) {
        expect(sent).toEqual([]);
        await panel.getByRole('button', { name: 'Translate this page' }).click();
        await extension.answerPermission(true);
        await expect(page.getByText('Icelandic / Another morning.')).toBeVisible();
        await panel.getByRole('button', { name: 'Restore original' }).click();
      }
      await panel.getByRole('combobox', { name: 'Target language' }).selectOption(temporary);
      await panel.close();
    }
    for (const [page, temporary] of choices) {
      const panel = await extension.openPopup(page);
      await expect(panel.getByRole('combobox', { name: 'Target language' })).toHaveValue(temporary);
      await panel.getByRole('button', { name: 'Translate this page' }).click();
      await expect(page.getByText(temporary + ' / Another morning.')).toBeVisible();
      await panel.close();
    }
    const account = ['https://model.test/proxy/v1/chat/completions', 'example-chat', 'Bearer ' + customModel.apiKey];
    expect(sent).toEqual([[...account, 'Icelandic'], [...account, 'Japanese'], [...account, 'French']]);
    const global = await openSettings(extension, second);
    await global.getByRole('link', { name: 'Preferences' }).click();
    await expect(global.getByRole('textbox', { name: 'Custom language' })).toHaveValue('Icelandic');
  });
});
