import { expect, test } from './extension';
import { customModel, notes, openSettings, saveModel } from './models';
import { mockTranslations } from './reading';
import { allowModel, selectionResult } from './selection';

test.use({ loadAtStartup: true, upgradeFrom: process.env.TRANSHIN_UPGRADE_FROM_V020 ?? '' });

test('C01 · the first page command after restart keeps both accounts and the custom target with general translation', async ({ extension, upgradeFrom }) => {
  const extensions = extension.context.pages()[0]!;
  await extensions.goto('chrome://extensions/');
  await extensions.getByRole('button', { name: /^Developer mode|^开发者模式/ }).click();
  await extensions.goto('about:blank');
  const first = await openSettings(extension);
  if (upgradeFrom) expect(await first.evaluate(() => chrome.runtime.getManifest().version)).toBe('0.2.0');
  const id = extension.id;
  await saveModel(first, { ...customModel, modelId: 'previous-model' });
  await first.getByLabel('Model ID', { exact: true }).fill(customModel.modelId);
  await first.getByRole('button', { name: 'Save model' }).click();
  await expect(first.getByText('Model saved', { exact: true })).toBeVisible();
  await allowModel(extension, first);
  await first.getByRole('button', { name: 'Add model' }).click();
  await saveModel(first, notes);
  await allowModel(extension, first, notes);
  const catalog = await first.evaluate(() => chrome.runtime.sendMessage({ type: 'model.read' }));
  expect(catalog.profiles).toEqual([
    expect.objectContaining({ modelId: customModel.modelId, revision: 1 }),
    expect.objectContaining({ modelId: notes.modelId, revision: 0 }),
  ]);
  await first.getByRole('link', { name: 'Advanced' }).click();
  await first.getByRole('combobox', { name: 'Selection model' }).selectOption({ label: notes.name });
  await first.getByRole('link', { name: 'Preferences' }).click();
  await first.getByRole('combobox', { name: 'Default target language' }).selectOption({ label: 'Custom…' });
  await first.getByRole('textbox', { name: 'Custom language' }).fill('Icelandic');
  await first.getByRole('button', { name: 'Apply' }).click();
  await first.getByRole('radio', { name: 'Dark' }).check();
  await first.getByRole('combobox', { name: 'Interface language' }).selectOption('zh-CN');
  await expect(first.getByRole('heading', { name: '偏好设置' })).toBeVisible();
  const dark = await first.locator('body').evaluate(body => getComputedStyle(body).backgroundColor);

  await extension.restart();
  expect(extension.id).toBe(id);
  const article = extension.context.pages()[0]!;
  await article.goto('chrome-extension://' + id + '/manifest.json');
  const access = await article.evaluate(() => chrome.permissions.getAll());
  expect(access.origins).toEqual(expect.arrayContaining(['https://model.test/*', 'https://notes.test/*']));
  const sent: string[][] = [];
  mockTranslations(extension, async ({ target, paragraphs }, request) => {
    const { model, messages } = await request.json();
    sent.push([request.url, request.headers.get('authorization')!, model, target, ...paragraphs.map(p => p.text)]);
    const general = /natural/i.test(messages[0].content) && /tone/i.test(messages[0].content);
    return paragraphs.map(({ id }) => ({ id, text: general ? 'Góðan daginn.' : 'Unknown style' }));
  });
  await article.route('https://reader.test/**', route => route.fulfill({ contentType: 'text/html', body: '<p>Good morning.</p>' }));
  await article.goto('https://reader.test/new');
  await article.bringToFront();
  expect(extension.requests.filter(item => item.startsWith('POST'))).toEqual([]);
  await extension.shortcut('Y');
  await expect.poll(() => sent.length).toBe(1);
  await expect(article.getByText('Góðan daginn.')).toBeVisible();
  await extension.shortcut('Y');
  await expect(article.locator('body')).toHaveText('Good morning.');
  expect(sent).toEqual([[customModel.baseUrl + '/chat/completions', 'Bearer ' + customModel.apiKey, customModel.modelId, 'Icelandic', 'Good morning.']]);

  const panel = await extension.openPopup(article);
  await expect(panel.getByRole('main')).toContainText('通用翻译');
  await expect(panel.getByRole('region', { name: '划词翻译' })).toContainText(notes.baseUrl);
  await expect(panel.locator('body')).toHaveCSS('background-color', dark);
  expect(await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'model.read' }))).toEqual(catalog);
  await panel.close();

  extension.mockModel(notes.baseUrl, async request => {
    const { model, messages } = await request.json();
    const input = JSON.parse(messages[1].content);
    sent.push([request.url, request.headers.get('authorization')!, model, input.target, input.text]);
    return selectionResult(input, 'Góðan daginn!');
  });
  await article.bringToFront();
  await article.locator('p').selectText();
  await extension.shortcut('U');
  await expect(article.getByRole('dialog')).toContainText('Góðan daginn!');
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual([notes.baseUrl + '/chat/completions', 'Bearer ' + notes.apiKey, notes.modelId, 'Icelandic', 'Good morning.']);
  const settings = await extension.context.newPage();
  await settings.goto('chrome-extension://' + id + '/options.html');
  await settings.getByRole('link', { name: '用户术语表' }).click();
  await expect(settings.getByText('还没有词条')).toBeVisible();
});
