import type { Page } from '@playwright/test';
import { expect, test } from './extension';
import { customModel, notes, openSettings, saveModel } from './models';
import { addPrompt } from './prompts';
import { mockTranslations } from './reading';
import { allowModel, selectionResult } from './selection';

test.use({ loadAtStartup: true, upgradeFrom: process.env.TRANSHIN_UPGRADE_FROM_V030 ?? '' });

function savedChoices(settings: Page) {
  return settings.evaluate(async () => ({
    models: await chrome.runtime.sendMessage({ type: 'model.read' }),
    ...await chrome.storage.local.get([
      'interfaceLanguage', 'theme', 'target', 'selectionProfileId', 'defaultStyle',
      'promptCatalog', 'glossary', 'glossaryRevisions',
    ]),
  }));
}

test('D02 · two saved recipients keep their own credentials and rules after upgrade and restart', async ({ extension, upgradeFrom }) => {
  const id = extension.id;
  const manager = extension.context.pages()[0]!;
  await manager.goto('chrome://extensions/');
  await manager.getByRole('button', { name: /^Developer mode|^开发者模式/ }).click();
  await manager.goto('about:blank');
  const first = await openSettings(extension);
  if (upgradeFrom) expect(await first.evaluate(() => chrome.runtime.getManifest().version)).toBe('0.3.0');
  await saveModel(first, { ...customModel, modelId: 'original' });
  await first.getByLabel('Model ID', { exact: true }).fill(customModel.modelId);
  await first.getByRole('button', { name: 'Save model' }).click();
  await expect(first.getByText('Model saved', { exact: true })).toBeVisible();
  await allowModel(extension, first);
  await first.getByRole('button', { name: 'Add model' }).click();
  await saveModel(first, notes);
  await allowModel(extension, first, notes);
  await first.getByRole('link', { name: 'Advanced' }).click();
  await first.getByLabel('Selection model').selectOption({ label: notes.name });
  await first.getByRole('link', { name: 'Preferences' }).click();
  await first.getByLabel('Default target language').selectOption({ label: 'Custom…' });
  await first.getByLabel('Custom language').fill('Icelandic');
  await first.getByRole('button', { name: 'Apply' }).click();
  await first.getByRole('radio', { name: 'Technical documentation' }).check();
  await first.getByRole('radio', { name: 'Dark' }).check();
  await first.getByRole('link', { name: 'Custom prompts' }).click();
  const prompt = 'Use concise sentences.\nKeep units unchanged.';
  await addPrompt(first, 'Guide', prompt);
  await first.getByRole('button', { name: 'Set as default' }).click();
  await expect(first.getByText('Default', { exact: true })).toBeVisible();
  await first.getByRole('link', { name: 'Glossary' }).click();
  await first.getByRole('button', { name: 'Add term' }).click();
  await expect(first.getByLabel('Custom language')).toHaveValue('Icelandic');
  await first.getByLabel('Source term').fill('worker');
  await first.getByLabel('Preferred translation').fill('vinnsla');
  await first.getByRole('button', { name: 'Save term' }).click();
  await expect(first.getByRole('status')).toHaveText('Term saved');
  await first.getByRole('link', { name: 'Preferences' }).click();
  await first.getByLabel('Interface language').selectOption('zh-CN');
  await expect(first.getByRole('heading', { name: '偏好设置' })).toBeVisible();
  const before = await savedChoices(first);
  expect(before.models.profiles.map(({ revision }: { revision: number }) => revision)).toEqual([1, 0]);

  await extension.restart();
  expect(extension.id).toBe(id);
  const settings = extension.context.pages()[0]!;
  await settings.goto('chrome-extension://' + id + '/options.html#usage');
  expect(await settings.evaluate(() => chrome.runtime.getManifest().version)).toBe('0.4.0');
  expect((await settings.evaluate(() => chrome.permissions.getAll())).origins)
    .toEqual(expect.arrayContaining(['https://model.test/*', 'https://notes.test/*']));
  await expect(settings.getByText('0 条 · 0 字节')).toBeVisible();
  await expect(settings.getByLabel('本地译文缓存')).toBeChecked();
  const today = settings.getByRole('region', { name: '今日' });
  await expect(today).toContainText('0 Token');
  await expect(today).toContainText('模型请求 0 次');
  await expect(today).toContainText('无缓存查询');
  await expect(settings.getByLabel('单页 Token 数')).toHaveValue('50000');
  await expect(settings.getByLabel('每日 Token 数')).toHaveValue('200000');
  await expect(settings.getByLabel('每批段数')).toHaveValue('10');
  await expect(settings.getByLabel('每批 Unicode 码点数')).toHaveValue('2000');
  await expect(settings.getByLabel('云端并发数')).toHaveValue('3');
  await expect(settings.getByLabel('本机并发数')).toHaveValue('1');
  expect(await savedChoices(settings)).toEqual(before);
  await settings.getByRole('link', { name: '偏好设置' }).click();
  await expect(settings.getByRole('radio', { name: '深色' })).toBeChecked();
  await expect(settings.getByRole('radio', { name: '技术文档' })).toBeChecked();
  await expect(settings.getByLabel('自定义语言')).toHaveValue('Icelandic');
  expect(extension.requests).toEqual(['GET ' + customModel.baseUrl + '/models', 'GET ' + notes.baseUrl + '/models']);

  const sent: unknown[] = [];
  async function receive(request: Request, recipient: typeof customModel) {
    const { model, messages } = await request.json();
    const input = JSON.parse(messages[1].content);
    sent.push({
      url: request.url, model, authorized: request.headers.get('authorization') === 'Bearer ' + recipient.apiKey,
      technical: /preconditions/i.test(messages[0].content), target: input.target, prompt: input.prompt,
      text: input.text ?? input.paragraphs[0].text,
    });
    return input;
  }
  mockTranslations(extension, async ({ paragraphs }, request) => {
    await receive(request, customModel);
    return paragraphs.map(({ id, text }) => ({ id, text: text.replace('Start', 'Ræsa') }));
  });
  extension.mockModel(notes.baseUrl, async request => {
    const input = await receive(request, notes);
    return selectionResult(input, input.text.replace('Start', 'Hefja'));
  });
  const article = await extension.context.newPage();
  await article.route('https://reader.test/**', route => route.fulfill({ contentType: 'text/html', body: '<p>Start worker.</p>' }));
  await article.goto('https://reader.test/guide');
  const panel = await extension.openPopup(article);
  await expect(panel.getByRole('main')).toContainText('Guide');
  await expect(panel.getByRole('region', { name: '划词翻译' })).toContainText(notes.baseUrl);
  expect(sent).toEqual([]);
  await panel.getByRole('button', { name: '翻译此页' }).click();
  await expect(article.getByText('Ræsa vinnsla.', { exact: true })).toBeVisible();
  await panel.getByRole('button', { name: '恢复原文' }).click();
  await expect(article.locator('p')).toHaveText('Start worker.');
  await panel.close();
  await article.locator('p').selectText();
  await extension.shortcut('U');
  await expect(article.getByRole('dialog')).toContainText('Hefja vinnsla.');
  const expected = { authorized: true, technical: true, target: 'Icelandic', text: expect.stringMatching(/^Start \[\[CODE_\d+\]\]\.$/) };
  expect(sent).toEqual([
    { ...expected, url: customModel.baseUrl + '/chat/completions', model: customModel.modelId, prompt },
    { ...expected, url: notes.baseUrl + '/chat/completions', model: notes.modelId, prompt: undefined },
  ]);
});
