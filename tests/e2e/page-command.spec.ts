import { expect, test, type Extension } from './extension';
import { customModel, openSettings, saveModel } from './models';
import { completion, mockTranslations } from './reading';

async function readyModel(extension: Extension) {
  const settings = await openSettings(extension);
  await saveModel(settings);
  extension.mockModel(customModel.baseUrl, () => completion('早上好。'));
  await settings.getByRole('button', { name: 'Test translation' }).click();
  await extension.answerPermission(true);
  await expect(settings.getByText('早上好。')).toBeVisible();
  return settings;
}

async function freshArticle(extension: Extension) {
  const page = extension.context.pages()[0]!;
  await page.route('https://reader.test/**', route => route.fulfill({
    contentType: 'text/html', body: '<p style="display:flex">Another morning.</p>',
  }));
  await page.goto('https://reader.test/story');
  return page;
}

test('B11 · Preferences follows Chrome when a shortcut is changed or cleared', async ({ extension }) => {
  const settings = await openSettings(extension);
  await settings.getByRole('link', { name: 'Preferences' }).click();
  await expect(settings.getByText(/Extensions → Keyboard shortcuts/)).toBeVisible();
  await expect(settings.getByText('Translate this page or restore original')).toBeVisible();
  const initial = process.platform === 'darwin' ? '⇧⌘Y' : 'Ctrl+Shift+Y';
  await expect(settings.getByText(initial, { exact: true })).toBeVisible();

  const shortcuts = await extension.context.newPage();
  await shortcuts.goto('chrome://extensions/shortcuts');
  const binding = shortcuts.locator('cr-shortcut-input').filter({
    has: shortcuts.getByRole('textbox', { name: /Translate this page/ }),
  });
  await binding.getByRole('button', { name: /Translate this page/ }).click();
  await shortcuts.keyboard.press('ControlOrMeta+Shift+7');
  await expect(binding.getByRole('textbox')).toHaveValue(/7$/);
  await settings.bringToFront();
  await expect(settings.getByText(initial.replace('Y', '7'), { exact: true })).toBeVisible();

  await shortcuts.bringToFront();
  await binding.getByRole('button', { name: /清除|Clear/ }).click();
  await expect(binding.getByRole('textbox')).toHaveValue('');
  await settings.bringToFront();
  await expect(settings.getByText('Unassigned', { exact: true })).toBeVisible();
});

test('B11 · the page shortcut starts on a new document and restores after a changed target without retranslating', async ({ extension }) => {
  const settings = await readyModel(extension);
  await settings.close();
  const article = await freshArticle(extension);
  const sent: string[] = [];
  mockTranslations(extension, ({ target, paragraphs }) => {
    sent.push(target);
    return paragraphs.map(({ id, text }) => ({ id, text: target + ' / ' + text }));
  });
  await extension.shortcut('Y');
  await expect(article.getByText('Simplified Chinese / Another morning.')).toBeVisible();
  const panel = await extension.openPopup(article);
  await panel.getByRole('combobox', { name: 'Target language' }).selectOption('Japanese');
  await expect(panel.getByRole('button', { name: 'Retranslate' })).toBeVisible();
  await panel.close();

  await extension.shortcut('Y');
  await expect(article.locator('body')).toHaveText('Another morning.');
  await expect(article.locator('p')).toHaveCSS('flex-wrap', 'nowrap');
  expect(sent).toEqual(['Simplified Chinese']);
  await extension.shortcut('Y');
  await expect(article.getByText('Japanese / Another morning.')).toBeVisible();
  expect(sent).toEqual(['Simplified Chinese', 'Japanese']);
});
