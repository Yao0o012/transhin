// B02/B07 · Browser accelerators and real selections in previously untouched documents.
// The local model endpoint can verify the payload and request count, not translation quality.
import { expect, test, type Extension } from './extension';
import { customModel, openSettings, saveModel } from './models';
import { allowModel, selectionButton, selectionResult, type SelectionInput } from './selection';

async function readyModel(extension: Extension) {
  const settings = await openSettings(extension);
  await saveModel(settings);
  await allowModel(extension, settings);
  await settings.close();
}

async function freshArticle(extension: Extension) {
  const article = extension.context.pages()[0]!;
  await article.route('https://reader.test/**', route => route.fulfill({
    contentType: 'text/html',
    body: '<p>Send <em>selected text</em> only.</p><p>Next phrase.</p><p contenteditable>PRIVATE_NOTE</p>',
  }));
  await article.goto('https://reader.test/story');
  await article.bringToFront();
  return article;
}

test('B02/B07 · the selection shortcut starts once on a fresh page and enables subsequent buttons', async ({ extension }) => {
  await readyModel(extension);
  const article = await freshArticle(extension);
  const sent: SelectionInput[] = [];
  const pending = Promise.withResolvers<void>();
  extension.mockModel(customModel.baseUrl, async request => {
    const input = JSON.parse((await request.json()).messages[1].content);
    sent.push(input);
    await pending.promise;
    return selectionResult(input, '选中文字');
  });
  await article.locator('em').selectText();
  await expect(selectionButton(article)).toHaveCount(0);
  expect(sent).toEqual([]);
  await extension.shortcut('U');
  await expect.poll(() => sent.length).toBe(1);
  await extension.shortcut('U');
  // A native key release only acknowledges Chromium's input, not delivery to the
  // document. Hold the HTTP response across the second key's dispatch window.
  await new Promise(resolve => setTimeout(resolve, 750));
  await expect(article.getByRole('dialog')).toContainText('Translating');
  expect(sent).toHaveLength(1);
  pending.resolve();
  await expect(article.getByRole('dialog')).toContainText('选中文字');
  await article.getByText('Next phrase.').selectText();
  await expect(selectionButton(article)).toHaveCount(1);
  await extension.shortcut('U');
  await expect(article.getByRole('dialog')).toContainText('选中文字');
  expect(sent).toEqual([
    { id: expect.any(String), mode: 'translation', text: 'selected text', target: 'Simplified Chinese' },
    { id: expect.any(String), mode: 'translation', text: 'Next phrase.', target: 'Simplified Chinese' },
  ]);
});

test('B11 · selection binding follows Chrome and the mouse button still works after unbinding', async ({ extension }) => {
  const settings = await openSettings(extension);
  await saveModel(settings);
  await allowModel(extension, settings);
  await settings.getByRole('link', { name: 'Preferences' }).click();
  const initial = process.platform === 'darwin' ? '⇧⌘U' : 'Ctrl+Shift+U';
  await expect(settings.getByText('Translate selected text', { exact: true })).toBeVisible();
  await expect(settings.getByText(initial, { exact: true })).toBeVisible();
  const shortcuts = await extension.context.newPage();
  await shortcuts.goto('chrome://extensions/shortcuts');
  const binding = shortcuts.locator('cr-shortcut-input').filter({
    has: shortcuts.getByRole('textbox', { name: /Translate selected text/ }),
  });
  await binding.getByRole('button', { name: /Translate selected text/ }).click();
  await shortcuts.keyboard.press('ControlOrMeta+Shift+8');
  await expect(binding.getByRole('textbox')).toHaveValue(/8$/);
  await settings.bringToFront();
  await expect(settings.getByText(initial.replace('U', '8'), { exact: true })).toBeVisible();

  const article = await freshArticle(extension);
  const sent: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const input = JSON.parse((await request.json()).messages[1].content);
    sent.push(input.text);
    return selectionResult(input, 'Selected: ' + input.text);
  });
  await article.locator('em').selectText();
  await extension.shortcut('8');
  await expect(article.getByRole('dialog')).toContainText('Selected: selected text');
  await shortcuts.bringToFront();
  await binding.getByRole('button', { name: /清除|Clear/ }).click();
  await expect(binding.getByRole('textbox')).toHaveValue('');
  await settings.bringToFront();
  await expect(settings.getByText('Unassigned', { exact: true })).toBeVisible();
  await article.bringToFront();
  await article.getByText('Next phrase.').selectText();
  await extension.shortcut('8');
  await selectionButton(article).click();
  await expect(article.getByRole('dialog')).toContainText('Selected: Next phrase.');
  expect(sent).toEqual(['selected text', 'Next phrase.']);
});

test('B05 · an empty or protected selection gets guidance without a page or selection request', async ({ extension }) => {
  await readyModel(extension);
  const article = await freshArticle(extension);
  for (const target of [undefined, article.getByText('PRIVATE_NOTE')]) {
    if (target) await target.selectText();
    await extension.shortcut('U');
    await expect(article.getByRole('alert')).toContainText('Select readable text');
    await article.keyboard.press('Escape');
    await expect(article.getByRole('alert')).toHaveCount(0);
  }
  const popup = await extension.openPopup(article);
  await expect(popup.getByRole('button', { name: 'Translate this page' })).toBeEnabled();
  expect(extension.requests.filter(url => url.startsWith('POST'))).toEqual([]);
});

test('B10 · the selection shortcut explains restricted pages in the extension', async ({ extension }) => {
  await extension.context.pages()[0]!.goto('chrome://version');
  const [panel] = await Promise.all([
    extension.context.waitForEvent('page', page => page.url() === 'chrome-extension://' + extension.id + '/popup.html'),
    extension.shortcut('U'),
  ]);
  await expect(panel.getByRole('alert')).toContainText('Cannot access this page');
  expect(extension.requests.filter(url => url.startsWith('POST'))).toEqual([]);
});

test.describe('Selection command after upgrade', () => {
  test.use({ upgradeFrom: process.env.TRANSHIN_UPGRADE_FROM ?? '' });
  test('B08/B10 · migration and granting access never replay a selection, restart retains the custom target',
    async ({ extension, upgradeFrom }) => {
      const settings = await openSettings(extension);
      await saveModel(settings);
      if (upgradeFrom) {
        await settings.getByRole('link', { name: 'Preferences' }).click();
        await settings.getByRole('combobox', { name: 'Default target language' }).selectOption({ label: 'Custom…' });
        await settings.getByRole('textbox', { name: 'Custom language' }).fill('Icelandic');
        await settings.getByRole('button', { name: 'Apply' }).click();
      } else {
        await settings.goto('chrome-extension://' + extension.id + '/manifest.json');
        await settings.evaluate(async () => {
          localStorage.setItem('target', 'Icelandic');
          await chrome.storage.local.remove(['target', 'theme', 'interfaceLanguage']);
        });
      }
      await extension.restart();
      const first = await freshArticle(extension);
      await first.locator('em').selectText();
      await extension.shortcut('U');
      await expect(first.getByRole('alert')).toContainText('load your preferences');
      const popup = await extension.openPopup(first);
      await expect(popup.getByRole('textbox', { name: 'Custom language' })).toHaveValue('Icelandic');
      await popup.close();
      expect(extension.requests.filter(url => url.startsWith('POST'))).toEqual([]);

      await extension.restart();
      const second = await freshArticle(extension);
      await second.getByText('Next phrase.').selectText();
      await extension.shortcut('U');
      await expect(second.getByRole('alert')).toContainText(/model\.test.*Settings/);
      const grant = await openSettings(extension, second);
      await allowModel(extension, grant);
      await grant.close();
      expect(extension.requests.filter(url => url.startsWith('POST'))).toEqual([]);

      const sent: SelectionInput[] = [];
      extension.mockModel(customModel.baseUrl, async request => {
        const input = JSON.parse((await request.json()).messages[1].content);
        sent.push(input);
        return selectionResult(input, 'Valinn texti');
      });
      await second.reload();
      await second.locator('em').selectText();
      await extension.shortcut('U');
      await expect(second.getByRole('dialog')).toContainText('Valinn texti');
      expect(sent.map(({ text, target }) => [text, target])).toEqual([['selected text', 'Icelandic']]);
    });
});
