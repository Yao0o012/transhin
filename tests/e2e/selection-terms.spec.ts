// C13: local glossary results, the browser clipboard and actual HTTP payloads.
// The shortcut targets Chromium's window. Native context-menu clicks require separate verification.
import type { Page } from '@playwright/test';
import { expect, test, type Extension } from './extension';
import { customModel, notes, openSettings, saveModel } from './models';
import { addPrompt } from './prompts';
import { completion } from './reading';
import { allowModel, selectionButton } from './selection';

async function saveTerm(settings: Page, word: string, translation: string, target = 'Simplified Chinese') {
  await settings.getByRole('button', { name: 'Add term' }).click();
  await settings.getByLabel('Source term').fill(word);
  await settings.getByLabel('Target language').selectOption(target);
  await settings.getByLabel('Preferred translation').fill(translation);
  await settings.getByRole('button', { name: 'Save term' }).click();
  await expect(settings.getByRole('status')).toHaveText('Term saved');
}

async function freshArticle(extension: Extension, settings: Page, body: string) {
  await settings.close();
  const page = extension.context.pages()[0]!;
  await page.route('https://reader.test/**', route => route.fulfill({
    contentType: 'text/html', body: '<meta charset="utf-8">' + body,
  }));
  await page.goto('https://reader.test/PRIVATE_ARTICLE');
  await page.bringToFront();
  await extension.context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://reader.test' });
  return page;
}

test('C13 · the first shortcut sends only the second port and its sentence to the selection model', async ({ extension }) => {
  const settings = await openSettings(extension);
  await saveModel(settings);
  await settings.getByRole('button', { name: 'Add model' }).click();
  await saveModel(settings, notes);
  await allowModel(extension, settings, notes);
  await settings.getByRole('link', { name: 'Advanced' }).click();
  await settings.getByRole('combobox', { name: 'Selection model' }).selectOption({ label: notes.name });
  await settings.getByRole('link', { name: 'Preferences' }).click();
  await settings.getByRole('radio', { name: 'Technical documentation' }).check();
  await expect(settings.getByRole('status')).toContainText(/saved/i);
  await settings.getByRole('link', { name: 'Custom prompts' }).click();
  await addPrompt(settings, 'PRIVATE_NAME', 'PRIVATE_PROMPT');
  await settings.getByRole('button', { name: /Set as default/ }).click();
  await expect(settings.getByText('Default', { exact: true })).toBeVisible();
  await settings.getByRole('link', { name: 'Glossary' }).click();
  await saveTerm(settings, 'port', 'PRIVATE_JAPANESE', 'Japanese');
  await saveTerm(settings, 'port', '本地接口');
  await saveTerm(settings, 'PRIVATE_OTHER', 'PRIVATE_TERM');
  const article = await freshArticle(extension, settings, `
    <p>PRIVATE_PREVIOUS.</p><p>PRIVATE_BEFORE. The port <b>forwards to</b> the <em>port</em>. PRIVATE_AFTER.</p>
    <p>PRIVATE_NEXT.</p>`);
  const requests: Request[] = [];
  extension.mockModel(notes.baseUrl, async request => {
    requests.push(request.clone());
    const { id, mode } = JSON.parse((await request.json()).messages[1].content);
    return completion(JSON.stringify({ id, mode, text: '端口', alternatives: ['港口', '左舷'] }));
  });
  const posts = () => extension.requests.filter(url => url.startsWith('POST'));
  await article.locator('em').selectText();
  await expect(selectionButton(article)).toHaveCount(0);
  expect(posts()).toEqual([]);
  await extension.shortcut('U');
  const dialog = article.getByRole('dialog');
  const result = 'My term\n本地接口\nIn this sentence\n端口\nOther common meanings\n港口\n左舷';
  await expect(dialog.getByRole('status').filter({ hasText: '端口' })).toHaveText(result);
  expect(requests).toHaveLength(1);
  const request = requests[0]!;
  expect(request.headers.get('authorization')).toBe('Bearer synthetic-notes-key');
  const body = await request.json();
  expect(body).toEqual({ model: 'notes-chat', stream: false, messages: [
    { role: 'system', content: expect.stringMatching(/offset/i) },
    { role: 'user', content: expect.any(String) },
  ] });
  expect(JSON.stringify(body)).not.toMatch(/PRIVATE|本地接口|preconditions|synthetic-|example-chat|reader\.test/i);
  expect(JSON.parse(body.messages[1].content)).toEqual({
    id: expect.any(String), mode: 'word', target: 'Simplified Chinese', text: 'port',
    sentence: 'The port forwards to the port.', offset: 25,
  });

  await dialog.getByRole('button', { name: 'Copy' }).click();
  await expect(dialog).toContainText('Copied');
  expect(await article.evaluate(() => navigator.clipboard.readText())).toBe(result);
  await article.locator('b').evaluate(node => { node.textContent = 'is near'; });
  await expect(dialog).toHaveCount(0);
  await expect(article.locator('em')).toHaveText('port');
  const popup = await extension.openPopup(article);
  await expect(popup.getByRole('button', { name: 'Translate this page' })).toBeEnabled();
  expect(posts()).toEqual(['POST https://notes.test/v1/chat/completions']);
});

test('C13 · the Chinese button copies the exact local term beside a general definition in the target language', async ({ extension }) => {
  const settings = await openSettings(extension);
  await saveModel(settings);
  await allowModel(extension, settings);
  await settings.getByRole('link', { name: 'Glossary' }).click();
  await saveTerm(settings, '城市', '市域  [[CODE_8]]');
  await settings.getByRole('link', { name: 'Preferences' }).click();
  await settings.getByLabel('Interface language').selectOption('zh-CN');
  await expect(settings.getByRole('link', { name: '用户术语表' })).toBeVisible();
  const article = await freshArticle(extension, settings,
    '<p>这是一个<span hidden>PRIVATE_HIDDEN</span><em>城市</em>。</p><p>PRIVATE_NEIGHBOR.</p>');
  const popup = await extension.openPopup(article);
  await expect(popup.getByRole('button', { name: '翻译此页' })).toBeEnabled();
  await popup.close();
  const bodies: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const body = await request.text();
    bodies.push(body);
    const { id, mode } = JSON.parse(JSON.parse(body).messages[1].content);
    return completion(JSON.stringify({ id, mode, text: '人口集中的地区', alternatives: ['无语境不应展示'] }));
  });

  await article.locator('em').selectText();
  const button = article.getByRole('button', { name: '翻译选中文本' });
  await expect(button).toBeVisible();
  expect(bodies).toEqual([]);
  await button.click();
  const dialog = article.getByRole('dialog');
  const result = '我的术语\n市域  [[CODE_8]]\n无可用语境 · 一般释义\n人口集中的地区';
  await expect(dialog.getByRole('status').filter({ hasText: '人口集中' })).toHaveText(result);
  await dialog.getByRole('button', { name: '复制', exact: true }).click();
  await expect(dialog).toContainText('已复制');
  expect(await article.evaluate(() => navigator.clipboard.readText())).toBe(result);
  await dialog.getByRole('button', { name: '关闭' }).click();
  await expect(dialog).toHaveCount(0);
  expect(bodies).toHaveLength(1);
  expect(bodies[0]).not.toMatch(/PRIVATE|市域|CODE_8|这是一个/);
  expect(JSON.parse(JSON.parse(bodies[0]!).messages[1].content)).toEqual({
    id: expect.any(String), mode: 'word', text: '城市', target: 'Simplified Chinese',
  });
});

test('C13 · the button shows a term only for a complete word in the current target', async ({ extension }) => {
  const settings = await openSettings(extension);
  await saveModel(settings);
  await allowModel(extension, settings);
  await settings.getByRole('link', { name: 'Glossary' }).click();
  await saveTerm(settings, 'port', '本地接口');
  await saveTerm(settings, 'port', 'ポート', 'Japanese');
  await settings.getByRole('button', { name: 'Add term' }).click();
  await settings.getByLabel('Source term').fill('café');
  await settings.getByLabel('Always keep original').check();
  await settings.getByRole('button', { name: 'Save term' }).click();
  await expect(settings.getByRole('status')).toHaveText('Term saved');
  const article = await freshArticle(extension, settings, `
    <p>Please sup<em>port</em> us.</p><p>The <em>portal</em> is open.</p>
    <p><em>Port</em> is a noun.</p><p>Which <em>port</em>?</p><p><em>cafe\u0301</em></p>`);
  const sent: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const body = await request.text();
    sent.push(body);
    const { id, mode } = JSON.parse(JSON.parse(body).messages[1].content);
    return completion(JSON.stringify({ id, mode, text: 'Model definition' }));
  });
  const popup = await extension.openPopup(article);
  await expect(popup.getByRole('button', { name: 'Translate this page' })).toBeEnabled();
  await popup.close();

  const dialog = article.getByRole('dialog');
  async function lookup(index: number, expected: string) {
    await article.locator('em').nth(index).selectText();
    await selectionButton(article).click();
    await expect(dialog.getByRole('status').filter({ hasText: 'Model definition' })).toHaveText(expected);
    await article.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  }
  const general = 'No sentence context · General meaning\nModel definition';
  const contextual = 'In this sentence\nModel definition';
  await lookup(0, general);
  await lookup(1, contextual);
  await lookup(2, contextual);
  await lookup(3, 'My term\n本地接口\n' + contextual);
  const change = await extension.openPopup(article);
  await change.getByRole('combobox', { name: 'Target language' }).selectOption('Traditional Chinese');
  await change.close();
  await lookup(4, 'My term\ncafe\u0301\n' + general);
  await lookup(3, contextual);
  expect(sent.join('')).not.toMatch(/本地接口|ポート|support/);
  expect(sent.map(body => {
    const { mode, text, target } = JSON.parse(JSON.parse(body).messages[1].content);
    return [mode, text, target];
  })).toEqual([
    ['word', 'port', 'Simplified Chinese'], ['word', 'portal', 'Simplified Chinese'],
    ['word', 'Port', 'Simplified Chinese'], ['word', 'port', 'Simplified Chinese'],
    ['word', 'cafe\u0301', 'Traditional Chinese'], ['word', 'port', 'Traditional Chinese'],
  ]);
});
