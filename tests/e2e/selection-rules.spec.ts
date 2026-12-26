import type { Page } from '@playwright/test';
import { expect, test, type Extension } from './extension';
import { addTerm } from './glossary';
import { customModel, notes, openSettings, saveModel } from './models';
import { addPrompt } from './prompts';
import { allowModel, selectionButton, selectionResult } from './selection';

const prompt = 'Keep punctuation.\nPreserve PRIVATE_PREFERENCE.';
const independent = { ...notes, baseUrl: customModel.baseUrl };

async function setup(extension: Extension, body: string) {
  const settings = await openSettings(extension);
  await saveModel(settings);
  await allowModel(extension, settings);
  await settings.getByRole('button', { name: 'Add model' }).click();
  await saveModel(settings, independent);
  await settings.getByRole('link', { name: 'Preferences' }).click();
  await settings.getByRole('radio', { name: 'Technical documentation' }).check();
  await expect(settings.getByRole('status')).toContainText(/saved/i);
  await settings.getByRole('link', { name: 'Custom prompts' }).click();
  await addPrompt(settings, 'PRIVATE_TITLE', prompt);
  await settings.getByRole('button', { name: /Set as default/ }).click();
  await expect(settings.getByText('Default', { exact: true })).toBeVisible();
  const article = extension.context.pages()[0]!;
  await article.route('https://reader.test/**', route => route.fulfill({ contentType: 'text/html', body }));
  await article.goto('https://reader.test/article');
  return { article, settings };
}

async function choose(settings: Page, label: string) {
  await settings.bringToFront();
  await settings.getByRole('link', { name: 'Advanced' }).click();
  await settings.getByRole('combobox', { name: 'Selection model' }).selectOption({ label });
}

async function copyResult(extension: Extension, article: Page, text: string) {
  const dialog = article.getByRole('dialog');
  await expect(dialog).toContainText(text);
  await expect(dialog.locator('a,code,em')).toHaveCount(0);
  await extension.context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://reader.test' });
  await dialog.getByRole('button', { name: 'Copy' }).click();
  await expect(dialog).toContainText('Copied');
  expect(await article.evaluate(() => navigator.clipboard.readText())).toBe(text);
}

test('C03/C14 · only a shared phrase lookup sends the effective prompt even on the same host', async ({ extension }) => {
  const { article, settings } = await setup(extension, '<p>PRIVATE_BEFORE <span>It may change.</span></p>');
  // Inspect all three outgoing requests, including the return to shared mode.
  await settings.bringToFront();
  await settings.getByRole('link', { name: 'Usage and performance' }).click();
  const cache = settings.getByRole('checkbox', { name: 'Local translation cache' });
  await cache.uncheck();
  await expect(cache).toBeEnabled();
  await expect(cache).not.toBeChecked();
  const sent: Request[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    sent.push(request.clone());
    const { messages } = await request.json();
    return selectionResult(JSON.parse(messages[1].content), '估值可能变化。');
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('combobox', { name: 'Translation style' }).selectOption({ label: 'Academic papers' });
  await panel.close();
  const dialog = article.getByRole('dialog');
  const modes = [customModel, independent, customModel];
  for (const [index, model] of modes.entries()) {
    if (index) await choose(settings, index === 1 ? independent.name : 'Share with page translation');
    await article.bringToFront();
    await article.locator('span').selectText();
    await expect(selectionButton(article)).toBeVisible();
    expect(sent).toHaveLength(index);
    await selectionButton(article).click();
    await expect(dialog).toContainText('估值可能变化。');
    await dialog.getByRole('button', { name: 'Close' }).click();
    await article.mouse.click(2, 2);
    expect(sent).toHaveLength(index + 1);
    const request = sent[index]!;
    expect(request.headers.get('authorization')).toBe('Bearer ' + model.apiKey);
    const body = await request.json();
    expect(body.model).toBe(model.modelId);
    expect(body.messages.map((message: { role: string }) => message.role)).toEqual(['system', 'user']);
    expect(body.messages[0].content).toMatch(/uncertainty/i);
    expect(body.messages[0].content).not.toMatch(/PRIVATE/);
    expect(JSON.parse(body.messages[1].content)).toEqual({
      id: expect.any(String), mode: 'translation', text: 'It may change.', target: 'Simplified Chinese',
      ...(index === 1 ? {} : { prompt }),
    });
    expect(JSON.stringify(body)).not.toMatch(/PRIVATE_TITLE|PRIVATE_BEFORE|synthetic-/);
    if (index === 1) expect(JSON.stringify(body)).not.toContain('PRIVATE_PREFERENCE');
  }
  expect(extension.requests.filter(url => url.startsWith('POST'))).toHaveLength(3);
});

test('C10/C14 · retry a cross-link selection with paragraph-specific terms and code, then use the independent shortcut', async ({ extension }) => {
  const { article, settings } = await setup(extension, `
    <p>PRIVATE_BEFORE <a href="/PRIVATE_HREF">Restart worker</a> <em>pool</em>.</p>
    <p>Check worker pool with <code>worker  pool --flag</code>. PRIVATE_AFTER</p>`);
  const original = await article.locator('p').allTextContents();
  await settings.getByRole('link', { name: 'Glossary' }).click();
  await addTerm(settings, { source: 'worker pool', translation: '工作池' });
  await addTerm(settings, { source: 'worker pool', target: 'Japanese', translation: 'ワーカー' });
  const sent: Request[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    sent.push(request.clone());
    const { messages } = await request.json();
    const input = JSON.parse(messages[1].content);
    const [first, second, command] = input.text.match(/\[\[CODE_\d+\]\]/g) ?? [];
    return selectionResult(input, sent.length === 1
      ? `重启${second}。\n\n用${command}检查${first}。`
      : `重启${first}。\n\n用${command}检查${second}。`);
  });
  const panel = await extension.openPopup(article);
  await expect(panel.getByRole('button', { name: 'Translate this page' })).toBeEnabled();
  await panel.close();
  const select = () => article.evaluate(() => {
    const first = document.querySelector('a')!.firstChild!;
    const end = document.querySelector('code')!.nextSibling!;
    getSelection()!.setBaseAndExtent(first, 0, end, 1);
  });
  await select();
  await expect(selectionButton(article)).toBeVisible();
  expect(sent).toHaveLength(0);
  await selectionButton(article).click();
  const dialog = article.getByRole('dialog');
  await expect.poll(() => sent.length).toBe(1);
  expect((await sent[0]!.clone().text()).match(/\[\[CODE_\d+\]\]/g)).toHaveLength(3);
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(dialog).not.toContainText(/工作池|CODE_/);
  expect(sent).toHaveLength(1);
  await dialog.getByRole('button', { name: 'Retry' }).click();
  const text = '重启工作池。\n\n用worker  pool --flag检查工作池。';
  await copyResult(extension, article, text);
  await dialog.getByRole('button', { name: 'Close' }).click();
  await choose(settings, independent.name);
  await article.bringToFront();
  await select();
  await extension.shortcut('U');
  await copyResult(extension, article, text);
  expect(sent).toHaveLength(3);
  for (const [index, request] of sent.entries()) {
    const model = index === 2 ? independent : customModel;
    expect(request.headers.get('authorization')).toBe('Bearer ' + model.apiKey);
    const body = await request.json();
    expect(body.model).toBe(model.modelId);
    expect(body.messages[0].content).toMatch(/preconditions/i);
    expect(JSON.stringify(body)).not.toMatch(/PRIVATE_(TITLE|HREF|BEFORE|AFTER)|worker|工作池|ワーカー|--flag/);
    const input = JSON.parse(body.messages[1].content);
    expect(input).toEqual({
      id: expect.any(String), mode: 'translation', text: expect.any(String), target: 'Simplified Chinese',
      ...(index === 2 ? {} : { prompt }),
    });
    expect(input.text.replace(/\[\[CODE_\d+\]\]/g, '#')).toBe('Restart #.\n\nCheck # with #.');
  }
  expect(await article.locator('p').allTextContents()).toEqual(original);
  const reopened = await extension.openPopup(article);
  await expect(reopened.getByRole('button', { name: 'Translate this page' })).toBeEnabled();
  expect(extension.requests.filter(url => url.startsWith('POST'))).toHaveLength(3);
});

test('C10/C14 · a local phrase stays copyable without host access and a partial match cannot extend the selection', async ({ extension }) => {
  const settings = await openSettings(extension);
  await saveModel(settings);
  await settings.getByRole('link', { name: 'Glossary' }).click();
  await addTerm(settings, { source: 'worker pool', translation: '工作池 [[CODE_0]]' });
  const article = extension.context.pages()[0]!;
  await article.route('https://reader.test/**', route => route.fulfill({
    contentType: 'text/html',
    body: '<p>worker <em>pool</em>, <code>worker  --run</code>.</p><p><span>Restart worker</span> pool.</p>',
  }));
  await article.goto('https://reader.test/article');
  await article.bringToFront();
  await article.locator('p').first().selectText();
  await extension.shortcut('U');
  await copyResult(extension, article, '工作池 [[CODE_0]], worker  --run.');
  await article.getByText('Restart worker', { exact: true }).selectText();
  await selectionButton(article).click();
  await expect(article.getByRole('alert')).toContainText(/model\.test.*Settings/);
  expect(extension.requests.filter(url => url.startsWith('POST'))).toEqual([]);
  await settings.bringToFront();
  await settings.getByRole('link', { name: 'Models' }).click();
  await settings.getByRole('button', { name: 'Edit Reading' }).click();
  await allowModel(extension, settings);
  await article.bringToFront();
  expect(extension.requests.filter(url => url.startsWith('POST'))).toEqual([]);
});

test('C10/C14 · a local middle paragraph remains between translated paragraphs without sending it', async ({ extension }) => {
  const { article, settings } = await setup(extension, `
    <section><p>Check the machine.</p><p>worker pool!</p><p>Stop the server.</p></section>`);
  await settings.getByRole('link', { name: 'Glossary' }).click();
  await addTerm(settings, { source: 'worker pool', translation: '工作池' });
  const sent: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const { messages } = await request.json();
    const input = JSON.parse(messages[1].content);
    sent.push(input.text);
    return selectionResult(input, '检查设备。\n\n停止服务器。');
  });
  await article.bringToFront();
  await article.locator('section').selectText();
  await extension.shortcut('U');
  await expect.poll(() => sent).toEqual(['Check the machine.\n\nStop the server.']);
  await copyResult(extension, article, '检查设备。\n\n工作池!\n\n停止服务器。');
});

test('C03/C14 · settings and panel explain the phrase recipient, style, prompt and applicable local glossary', async ({ extension }) => {
  const { article, settings } = await setup(extension, '<p>A public phrase.</p>');
  await settings.getByRole('link', { name: 'Glossary' }).click();
  await addTerm(settings, { source: 'worker pool', translation: '工作池' });
  await addTerm(settings, { source: 'port', translation: '端口' });
  await addTerm(settings, { source: 'port', target: 'Japanese', translation: 'ポート' });
  const summary = (page: Page) => page.getByRole('region', { name: 'Selection translation' });
  await choose(settings, 'Share with page translation');
  await expect(summary(settings)).toContainText(customModel.baseUrl);
  await expect(summary(settings)).toContainText('Technical documentation');
  await expect(summary(settings)).toContainText(/sends.*PRIVATE_TITLE/i);
  await expect(summary(settings)).toContainText(/local glossary.*2/i);
  const first = await extension.openPopup(article);
  await first.getByRole('combobox', { name: 'Target language' }).selectOption('Japanese');
  await first.getByRole('combobox', { name: 'Translation style' }).selectOption('academic');
  await expect(summary(first)).toContainText(customModel.modelId);
  await expect(summary(first)).toContainText('Academic papers');
  await expect(summary(first)).toContainText(/sends.*PRIVATE_TITLE/i);
  await expect(summary(first)).toContainText(/local glossary.*1/i);
  await first.getByRole('combobox', { name: 'Custom prompt' }).selectOption('off');
  await expect(summary(first)).toContainText('No custom prompt');
  await first.getByRole('combobox', { name: 'Custom prompt' }).selectOption({ index: 0 });
  await first.close();

  await choose(settings, independent.name);
  await expect(summary(settings)).toContainText('Page prompt is not sent');
  const second = await extension.openPopup(article);
  await expect(summary(second)).toContainText(independent.modelId);
  await expect(summary(second)).toContainText('Academic papers');
  await expect(summary(second)).toContainText('Page prompt is not sent');
  await expect(summary(second)).toContainText(/local glossary.*1/i);
  await expect(second.locator('body')).not.toContainText(/PRIVATE_PREFERENCE|工作池|端口|ポート/);
  await second.close();
  await settings.bringToFront();
  await settings.getByRole('link', { name: 'Preferences' }).click();
  await settings.getByLabel('Interface language').selectOption('zh-CN');
  const panel = await extension.openPopup(article);
  const translated = panel.getByRole('region', { name: '划词翻译' });
  await expect(translated).toContainText('学术论文');
  await expect(translated).toContainText('不发送整页提示词');
  await expect(translated).toContainText(/本地术语.*1/);
  expect(extension.requests.filter(url => url.startsWith('POST'))).toEqual([]);
});

test('C03/C14 · a failed lookup cannot reuse a prompt after explicitly selecting the same model or changing style', async ({ extension }) => {
  const { settings, article } = await setup(extension, '<p>First sentence.</p><p>Second sentence.</p>');
  const sent: Request[] = [];
  extension.mockModel(customModel.baseUrl, request => {
    sent.push(request.clone());
    return Response.json({ choices: [] });
  });
  await article.bringToFront();
  const dialog = article.getByRole('dialog');
  const retry = dialog.getByRole('button', { name: 'Retry' });
  for (const [index, paragraph] of (await article.locator('p').all()).entries()) {
    await paragraph.selectText();
    await extension.shortcut('U');
    await expect(retry).toBeVisible();
    if (!index) {
      await choose(settings, customModel.name);
      await article.bringToFront();
    } else {
      const panel = await extension.openPopup(article);
      await panel.getByRole('combobox', { name: 'Translation style' }).selectOption('learning');
      await panel.close();
    }
    await retry.click();
    await expect(dialog.getByRole('alert')).toContainText(/changed.*select/i);
    await expect(retry).toHaveCount(0);
    expect(sent).toHaveLength(index + 1);
  }
  expect(await sent[0]!.text()).toContain('PRIVATE_PREFERENCE');
  expect(await sent[1]!.text()).not.toContain('PRIVATE_PREFERENCE');
});

test('C14 · automatic retry checks sharing again before sending private instructions', async ({ extension }) => {
  const { settings, article } = await setup(extension, '<p>Retry this phrase.</p>');
  const sent: Request[] = [];
  const release = Promise.withResolvers<void>();
  extension.mockModel(customModel.baseUrl, async request => {
    sent.push(request.clone());
    await release.promise;
    return new Response(null, { status: 504 });
  });
  await article.bringToFront();
  await article.locator('p').selectText();
  await extension.shortcut('U');
  try {
    await expect.poll(() => sent.length).toBe(1);
    await choose(settings, customModel.name);
  } finally {
    release.resolve();
  }
  await article.bringToFront();
  await expect(article.getByRole('alert')).toContainText(/changed.*select/i);
  expect(sent).toHaveLength(1);
  expect(await sent[0]!.text()).toContain('PRIVATE_PREFERENCE');
});

test('C10/C14 · selecting part of a word at either edge cannot turn it into a local term', async ({ extension }) => {
  const { article, settings } = await setup(extension, '<p>sup<em>port and port and port</em>al</p>');
  await settings.getByRole('link', { name: 'Glossary' }).click();
  await addTerm(settings, { source: 'port', translation: '端口' });
  const sent: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const { messages } = await request.json();
    const input = JSON.parse(messages[1].content);
    sent.push(input.text);
    return selectionResult(input, input.text.replaceAll(' and ', ' 和 '));
  });
  await article.bringToFront();
  await article.locator('em').selectText();
  await extension.shortcut('U');
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toMatch(/^port and \[\[CODE_\d+\]\] and port$/);
  await expect(article.getByRole('dialog')).toContainText('port 和 端口 和 port');
});

test('C10/C14 · spaces inside the selection keep both edge terms whole', async ({ extension }) => {
  const { article, settings } = await setup(extension, '<p>left<em> port and port </em>right</p>');
  await settings.getByRole('link', { name: 'Glossary' }).click();
  await addTerm(settings, { source: 'port', translation: '端口' });
  const sent: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const { messages } = await request.json();
    const input = JSON.parse(messages[1].content);
    sent.push(input.text);
    return selectionResult(input, input.text.replace(' and ', ' 和 '));
  });
  await article.bringToFront();
  await article.locator('em').selectText();
  await extension.shortcut('U');
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toMatch(/^\[\[CODE_\d+\]\] and \[\[CODE_\d+\]\]$/);
  await expect(article.getByRole('dialog')).toContainText('端口 和 端口');
});
