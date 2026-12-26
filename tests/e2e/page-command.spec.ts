import { expect, test, type Extension } from './extension';
import { customModel, openSettings, saveModel } from './models';
import { completion, mockTranslations, singleParagraph } from './reading';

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
  const settings = await readyModel(extension);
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

  const article = await freshArticle(extension);
  await article.bringToFront();
  mockTranslations(extension, ({ paragraphs }) => paragraphs.map(({ id }) => ({ id, text: '早晨。' })));
  await extension.shortcut('7');
  await expect(article.getByText('早晨。')).toBeVisible();

  await shortcuts.bringToFront();
  await binding.getByRole('button', { name: /清除|Clear/ }).click();
  await expect(binding.getByRole('textbox')).toHaveValue('');
  await settings.bringToFront();
  await expect(settings.getByText('Unassigned', { exact: true })).toBeVisible();
  await article.bringToFront();
  await extension.shortcut('7');
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Restore original' }).click();
  await expect(article.locator('body')).toHaveText('Another morning.');
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await expect(article.getByText('早晨。')).toBeVisible();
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

async function shortcutPanel(extension: Extension) {
  const [panel] = await Promise.all([
    extension.context.waitForEvent('page', {
      predicate: page => page.url().startsWith('chrome-extension://' + extension.id + '/popup.html'),
      timeout: 3500,
    }),
    extension.shortcut('Y'),
  ]);
  return panel;
}

test('B10 · a restricted page shows access advice in the extension without any text request', async ({ extension }) => {
  const settings = await readyModel(extension);
  await settings.close();
  await extension.context.pages()[0]!.goto('chrome://version');
  const panel = await shortcutPanel(extension);
  await expect(panel.getByRole('alert')).toContainText('Cannot access this page');
  await expect(panel.getByRole('button', { name: 'Translate this page' })).toBeDisabled();
  expect(extension.requests.filter(request => request.startsWith('POST'))).toHaveLength(1);
});

test('B10 · the service host is identified and a separate grant never replays an earlier page command', async ({ extension }) => {
  const settings = await openSettings(extension);
  await saveModel(settings);
  await settings.close();
  const article = await freshArticle(extension);
  const sent: string[] = [];
  mockTranslations(extension, ({ paragraphs }) => paragraphs.map(({ id, text }) => {
    sent.push(text);
    return { id, text: '翻译成功。' };
  }));
  const panel = await shortcutPanel(extension);
  const grant = panel.getByRole('button', { name: 'Allow access to model.test' });
  await grant.click();
  await extension.answerPermission(false);
  await expect(panel.getByRole('alert')).toContainText('Allow access to model.test');
  await grant.click();
  await extension.answerPermission(true);
  await expect(grant).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Translate this page' })).toBeEnabled();
  await panel.close();
  await article.locator('p').evaluate(p => { p.textContent = 'After permission.'; });
  expect(sent).toEqual([]);
  await extension.shortcut('Y');
  await expect(article.getByText('翻译成功。')).toBeVisible();
  expect(sent).toEqual(['After permission.']);
});

test.describe('Page command after upgrade', () => {
  test.use({ upgradeFrom: process.env.TRANSHIN_UPGRADE_FROM ?? '' });
  test('B08 · direct invocation loads legacy preferences without sending until a new action after restart', async ({ extension, upgradeFrom }) => {
    const settings = await readyModel(extension);
    if (upgradeFrom) {
      await settings.getByRole('link', { name: 'Preferences' }).click();
      await settings.getByRole('combobox', { name: 'Default target language' }).selectOption({ label: 'Custom…' });
      await settings.getByRole('textbox', { name: 'Custom language' }).fill('Icelandic');
      await settings.getByRole('button', { name: 'Apply' }).click();
    } else {
      // Recreate the v0.1 extension storage boundary before launching the new version.
      await settings.goto('chrome-extension://' + extension.id + '/manifest.json');
      await settings.evaluate(async () => {
        localStorage.setItem('target', 'Icelandic');
        await chrome.storage.local.remove(['target', 'theme', 'interfaceLanguage']);
      });
    }
    await extension.restart();
    const sent: string[][] = [];
    mockTranslations(extension, async ({ target, paragraphs }, request) => {
      sent.push([request.url, (await request.json()).model, target, singleParagraph(paragraphs).text]);
      return paragraphs.map(({ id }) => ({ id, text: 'Halló.' }));
    });
    await freshArticle(extension);
    const migration = await shortcutPanel(extension);
    await expect(migration.getByText(/preferences.*loaded.*shortcut again/i)).toBeVisible();
    await expect(migration.getByRole('textbox', { name: 'Custom language' })).toHaveValue('Icelandic');
    expect(sent).toEqual([]);
    await extension.restart();
    const article = await freshArticle(extension);
    // Chromium may withdraw optional host grants when reloading an unpacked extension.
    const panel = () => extension.context.pages().find(page =>
      page.url() === 'chrome-extension://' + extension.id + '/popup.html');
    await extension.shortcut('Y');
    await expect.poll(() => !!sent.length || !!panel()).toBe(true);
    const permission = panel();
    if (permission) {
      await expect(permission.getByRole('textbox', { name: 'Custom language' })).toHaveValue('Icelandic');
      const allow = permission.getByRole('button', { name: 'Allow access to model.test' });
      await allow.click();
      await extension.answerPermission(true);
      await expect(allow).toHaveCount(0);
      await permission.close();
      expect(sent).toEqual([]);
      await extension.shortcut('Y');
    }
    await expect(article.getByText('Halló.')).toBeVisible();
    expect(sent).toEqual([['https://model.test/proxy/v1/chat/completions', 'example-chat', 'Icelandic', 'Another morning.']]);
  });
});

test('B09/B10 · the first command distinguishes restricted pages from a missing model', async ({ extension }) => {
  const page = extension.context.pages()[0]!;
  await page.goto('chrome://version');
  const restricted = await shortcutPanel(extension);
  await expect(restricted.getByRole('alert')).toContainText('Cannot access this page');
  await restricted.close();
  await freshArticle(extension);
  const setup = await shortcutPanel(extension);
  await expect(setup.getByRole('button', { name: 'Set up a model' })).toBeVisible();
  await expect(setup.getByRole('alert')).toHaveCount(0);
  expect(extension.requests.filter(request => request.startsWith('POST'))).toEqual([]);
});
