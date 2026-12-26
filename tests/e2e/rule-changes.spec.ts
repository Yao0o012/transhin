import type { Page } from '@playwright/test';
import { expect, test, type Extension } from './extension';
import { customModel, openSettings, saveModel } from './models';
import { addPrompt } from './prompts';
import { mockTranslations, modelInput, singleParagraph, translated, translationRequest } from './reading';
import { allowModel, selectionButton, selectionRequest, selectionResult } from './selection';

const first = 'Check the port before starting.';
const second = 'Save your settings before leaving.';
const original = 'Use short sentences.';
const revised = 'Write for a technical audience.';

async function setup(extension: Extension, html = '<p>' + first + '</p>') {
  const settings = await openSettings(extension);
  await saveModel(settings);
  await allowModel(extension, settings);
  await settings.getByRole('link', { name: 'Custom prompts' }).click();
  await addPrompt(settings, 'Manual', original);
  await settings.getByRole('button', { name: 'Set as default' }).click();
  await expect(settings.getByText('Default', { exact: true })).toBeVisible();
  const article = extension.context.pages()[0]!;
  await article.route('https://reader.test/**', route => route.fulfill({ contentType: 'text/html', body: html }));
  await article.goto('https://reader.test/article');
  return { settings, article };
}

async function editPrompt(settings: Page, name: string, change: { name?: string; body?: string }) {
  await settings.bringToFront();
  await settings.getByRole('button', { name: 'Edit ' + name }).click();
  if (change.name) await settings.getByLabel('Prompt name').fill(change.name);
  if (change.body) await settings.getByLabel('Prompt text').fill(change.body);
  await settings.getByRole('button', { name: 'Save prompt' }).click();
  await expect(settings.getByRole('status')).toHaveText('Prompt saved');
}

async function stopped(extension: Extension, article: Page) {
  const panel = await extension.openPopup(article);
  await expect(panel.getByRole('heading', { name: 'Stopped' })).toBeVisible();
  await expect(panel.getByRole('alert').filter({ hasText: /rules.*retranslate.*restore/i })).toBeVisible();
  await expect(panel.getByRole('button', { name: /Pause|Resume/ })).toHaveCount(0);
  return panel;
}

test('C07 · editing active prompt text aborts the pending request and keeps completed paragraphs until retranslation', async ({ extension }) => {
  const { settings, article } = await setup(extension, '<p>' + first + '</p><hr><p>' + second + '</p>');
  await addPrompt(settings, 'Unused', 'Use technical terms.');
  const sent: [string, string][] = [];
  const late = Promise.withResolvers<void>();
  let pending: AbortSignal | undefined;
  mockTranslations(extension, async ({ paragraphs }, request) => {
    const { id, text } = singleParagraph(paragraphs);
    const { prompt } = await modelInput<{ prompt: string }>(request);
    sent.push([text, prompt]);
    if (text === second && prompt === original) {
      pending = request.signal;
      await late.promise;
    }
    return [{ id, text: (prompt === revised ? '新译 ' : '旧译 ') + text }];
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  try {
    await expect.poll(() => pending?.aborted).toBe(false);
    await expect(article.getByText('旧译 ' + first)).toBeVisible();
    await panel.close();
    await editPrompt(settings, 'Manual', { name: 'Guide' });
    await editPrompt(settings, 'Unused', { body: 'Use sentence case.' });
    expect(pending?.aborted).toBe(false);
    await editPrompt(settings, 'Guide', { body: revised });
    await expect.poll(() => pending?.aborted).toBe(true);
  } finally {
    late.resolve();
  }
  const next = await stopped(extension, article);
  await expect(article.locator('body')).toHaveText(first + '旧译 ' + first + second);
  expect(sent).toEqual([[first, original], [second, original]]);
  await next.getByRole('button', { name: 'Retranslate' }).click();
  await expect(article.locator('body')).toHaveText(first + '新译 ' + first + second + '新译 ' + second);
  expect(sent).toEqual([[first, original], [second, original], [first, revised], [second, revised]]);
});

async function addTerm(settings: Page, target = 'Simplified Chinese') {
  await settings.bringToFront();
  await settings.getByRole('link', { name: 'Glossary' }).click();
  await settings.getByRole('button', { name: 'Add term' }).click();
  await settings.getByLabel('Source term').fill('port');
  await settings.getByRole('combobox', { name: 'Target language' }).selectOption(target);
  await settings.getByLabel('Preferred translation').fill(target === 'Japanese' ? 'ポート' : '端口');
  await settings.getByRole('button', { name: 'Save term' }).click();
  await expect(settings.getByRole('status')).toHaveText('Term saved');
}

test('C07 · only applicable glossary changes stop a paused task, even when the number of entries stays the same', async ({ extension }) => {
  const { settings, article } = await setup(extension);
  await addTerm(settings);
  const sent: string[] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    const { id, text } = singleParagraph(paragraphs);
    sent.push(text);
    return [{ id, text: '检查' + text.match(/\[\[CODE_\d+\]\]/)?.[0] }];
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await expect(article.locator('p')).toHaveText(first + '检查端口');
  await panel.getByRole('button', { name: 'Pause' }).click();
  await expect(panel.getByRole('heading', { name: 'Paused' })).toBeVisible();
  await panel.close();
  await addTerm(settings, 'Japanese');
  const paused = await extension.openPopup(article);
  await expect(paused.getByRole('button', { name: 'Resume' })).toBeVisible();
  await expect(paused.getByRole('button', { name: 'Retranslate' })).toHaveCount(0);
  await paused.close();
  await settings.bringToFront();
  await settings.getByRole('button', { name: 'Edit port Simplified Chinese' }).click();
  await settings.getByLabel('Preferred translation').fill('接口');
  await settings.getByRole('button', { name: 'Save term' }).click();
  await expect(settings.getByRole('status')).toHaveText('Term saved');
  const next = await stopped(extension, article);
  await expect(article.locator('p')).toHaveText(first + '检查端口');
  expect(sent).toEqual(['Check the [[CODE_0]] before starting.']);
  await next.getByRole('button', { name: 'Retranslate' }).click();
  await expect(article.locator('p')).toHaveText(first + '检查接口');
  expect(sent).toHaveLength(2);
  await next.getByRole('button', { name: 'Restore original' }).click();
  await expect(article.locator('p')).toHaveText(first);
});

test('C14 · shared phrase lookup aborts on a prompt body edit and ignores the late response', async ({ extension }) => {
  const { settings, article } = await setup(extension, '<p>Check the <em>port number</em> here.</p>');
  const sent: Request[] = [];
  const late = Promise.withResolvers<void>();
  extension.mockModel(customModel.baseUrl, async request => {
    sent.push(request);
    const input = await selectionRequest(request);
    await late.promise;
    return selectionResult(input, '过时的译文');
  });
  const panel = await extension.openPopup(article);
  await expect(panel.getByRole('button', { name: 'Translate this page' })).toBeEnabled();
  await panel.close();
  await article.locator('em').selectText();
  await selectionButton(article).click();
  try {
    await expect.poll(() => sent[0]?.signal.aborted).toBe(false);
    expect(await selectionRequest(sent[0]!)).toMatchObject({ text: 'port number', mode: 'translation', prompt: original });
    await editPrompt(settings, 'Manual', { body: revised });
    await expect.poll(() => sent[0]?.signal.aborted).toBe(true);
  } finally {
    late.resolve();
  }
  await article.bringToFront();
  const dialog = article.getByRole('dialog');
  await expect(dialog.getByRole('alert')).toContainText(/changed.*select/i);
  await expect(dialog.getByRole('button', { name: 'Retry' })).toHaveCount(0);
  await expect(dialog).not.toContainText('过时的译文');
  await expect(article.locator('p')).toHaveText('Check the port number here.');
  expect(sent).toHaveLength(1);
});

test('C05/C07 · prompt and glossary editors explain which operations will stop before saving or deleting', async ({ extension }) => {
  const { settings } = await setup(extension);
  await settings.getByRole('button', { name: 'Edit Manual' }).click();
  await settings.getByLabel('Prompt text').fill(revised);
  await expect(settings.getByText(/changing.*text.*stop.*using this prompt/i)).toBeVisible();
  await expect(settings.getByText(/renaming.*continue|renaming.*does not stop/i)).toBeVisible();
  await settings.getByRole('button', { name: 'Cancel', exact: true }).click();
  const warnings: string[] = [];
  settings.on('dialog', async dialog => {
    warnings.push(dialog.message());
    await dialog.dismiss();
  });
  await settings.getByRole('button', { name: 'Delete Manual' }).click();
  expect(warnings[0]).toMatch(/default.*disabled.*stop.*using this prompt/is);
  await expect(settings.getByText(original, { exact: true })).toBeVisible();
  await addTerm(settings);
  await settings.getByRole('button', { name: 'Edit port Simplified Chinese' }).click();
  await expect(settings.getByText(/changes.*stop.*selection.*affected languages/i)).toBeVisible();
  await settings.getByRole('button', { name: 'Cancel', exact: true }).click();
  await settings.getByRole('button', { name: 'Delete port Simplified Chinese' }).click();
  expect(warnings[1]).toMatch(/stop.*selection.*affected languages/i);
  await expect(settings.getByText('端口', { exact: true })).toBeVisible();
  expect(extension.requests.filter(url => url.startsWith('POST'))).toEqual([]);
});

test('C07 · deleting an applicable term aborts the model connection while the reader is frozen', async ({ extension }) => {
  const { settings, article } = await setup(extension);
  await addTerm(settings);
  const sent: string[] = [];
  const late = Promise.withResolvers<void>();
  let pending: AbortSignal | undefined;
  mockTranslations(extension, async ({ paragraphs }, request) => {
    const { id, text } = singleParagraph(paragraphs);
    sent.push(text);
    pending = request.signal;
    await late.promise;
    return [{ id, text: '旧译 ' + text }];
  });
  const reader = await extension.context.newCDPSession(article);
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  try {
    await expect.poll(() => pending?.aborted).toBe(false);
    await panel.close();
    await settings.bringToFront();
    await reader.send('Page.setWebLifecycleState', { state: 'frozen' });
    settings.once('dialog', dialog => dialog.accept());
    await settings.getByRole('button', { name: 'Delete port Simplified Chinese' }).click();
    await expect(settings.getByRole('status')).toHaveText('Term deleted');
    await expect.poll(() => pending?.aborted).toBe(true);
  } finally {
    late.resolve();
    await reader.send('Page.setWebLifecycleState', { state: 'active' });
    await reader.detach();
  }
  await stopped(extension, article);
  await expect(article.locator('p')).toHaveText(first);
  expect(sent).toEqual(['Check the [[CODE_0]] before starting.']);
});

test('C05/C07 · deleting an explicit prompt while waiting for new text requires a new choice', async ({ extension }) => {
  const { settings, article } = await setup(extension);
  await addPrompt(settings, 'Report', revised);
  const sent: (string | undefined)[] = [];
  mockTranslations(extension, async ({ paragraphs }, request) => {
    sent.push((await modelInput<{ prompt?: string }>(request)).prompt);
    return paragraphs.map(({ id, text }) => ({ id, text: '译 ' + text }));
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('combobox', { name: 'Custom prompt' }).selectOption({ label: 'Report' });
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await expect(panel.getByRole('heading', { name: 'Waiting for new text' })).toBeVisible();
  await panel.close();
  await settings.bringToFront();
  settings.once('dialog', dialog => dialog.accept());
  await settings.getByRole('button', { name: 'Delete Report' }).click();
  await expect(settings.getByRole('status')).toHaveText('Prompt deleted');
  const next = await stopped(extension, article);
  await expect(next.getByRole('alert').filter({ hasText: /prompt.*deleted/i })).toBeVisible();
  await expect(next.getByRole('button', { name: 'Retranslate' })).toHaveCount(0);
  await article.evaluate(text => {
    const p = document.createElement('p');
    p.textContent = text;
    document.body.append(p);
  }, second);
  await next.getByRole('combobox', { name: 'Custom prompt' }).selectOption({ label: 'Off' });
  await expect(next.getByRole('button', { name: 'Retranslate' })).toBeEnabled();
  await expect(article.locator('p')).toHaveText([first + '译 ' + first, second]);
  expect(sent).toEqual([revised]);
  await next.getByRole('button', { name: 'Retranslate' }).click();
  await expect(article.locator('p')).toHaveText([first + '译 ' + first, second + '译 ' + second]);
  expect(sent).toEqual([revised, undefined]);
});

test('C07 · an edit during backoff stops old retries without resetting the account cooldown', async ({ extension }) => {
  const { settings, article } = await setup(extension);
  const prompts: string[] = [];
  const times: number[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    times.push(Date.now());
    const { paragraphs } = await translationRequest(request);
    const { id, text } = singleParagraph(paragraphs);
    expect(text).toBe(first);
    prompts.push((await modelInput<{ prompt: string }>(request)).prompt);
    if (times.length === 1) return new Response(null, { status: 429, headers: { 'Retry-After': '6' } });
    return translated([{ id, text: '重译成功' }]);
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await expect(panel.getByRole('heading', { name: 'Waiting to retry' })).toBeVisible();
  await panel.close();
  await editPrompt(settings, 'Manual', { body: revised });
  const next = await stopped(extension, article);
  await expect(article.locator('p')).toHaveText(first);
  expect(prompts).toEqual([original]);
  await next.getByRole('button', { name: 'Retranslate' }).click();
  await expect(next.getByRole('heading', { name: 'Waiting to retry' })).toBeVisible();
  await expect(article.locator('p')).toHaveText(first + '重译成功', { timeout: 10_000 });
  expect(prompts).toEqual([original, revised]);
  expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(6000);
});

async function stopWorker(extension: Extension) {
  const browser = await extension.context.browser()!.newBrowserCDPSession();
  try {
    const workers = async () => (await browser.send('Target.getTargets')).targetInfos.filter(
      item => item.type === 'service_worker' && item.url === 'chrome-extension://' + extension.id + '/background.js');
    const [worker] = await workers();
    expect(worker).toBeDefined();
    await browser.send('Target.closeTarget', { targetId: worker!.targetId });
    await expect.poll(workers).toEqual([]);
  } finally {
    await browser.detach();
  }
}

for (const [mode, text] of [['word', 'port'], ['translation', first]] as const) {
  test(`C13/C14 · failed ${mode} retry cannot pick up a changed glossary after worker restart`, async ({ extension }) => {
    const { article, settings } = await setup(extension, '<p>' + text + '</p>');
    const sent: Request[] = [];
    extension.mockModel(customModel.baseUrl, async request => {
      sent.push(request);
      return selectionResult(await selectionRequest(request), '');
    });
    await article.bringToFront();
    await article.locator('p').selectText();
    await extension.shortcut('U');
    const dialog = article.getByRole('dialog');
    const retry = dialog.getByRole('button', { name: 'Retry' });
    await expect(retry).toBeVisible();
    expect(await selectionRequest(sent[0]!)).toMatchObject({ mode, text });
    await addTerm(settings);
    // Undo the visible change. A reference from before both writes is still obsolete.
    settings.once('dialog', dialog => dialog.accept());
    await settings.getByRole('button', { name: 'Delete port Simplified Chinese' }).click();
    await expect(settings.getByRole('status')).toHaveText('Term deleted');
    await article.bringToFront();
    await stopWorker(extension);
    await retry.click();
    await expect(dialog.getByRole('alert')).toContainText(/changed.*select/i);
    await expect(retry).toHaveCount(0);
    await expect(article.locator('p')).toHaveText(text);
    expect(sent).toHaveLength(1);
  });
}

for (const [mode, text] of [['word', 'port'], ['translation', first]] as const) {
  test(`C13/C14 · pending ${mode} ignores an unused prompt but stops on a relevant term change`, async ({ extension }) => {
    const { article, settings } = await setup(extension, '<p>' + text + '</p>');
    if (mode === 'translation') {
      // Explicit designation makes even the same account independent.
      await settings.getByRole('link', { name: 'Advanced' }).click();
      await settings.getByRole('combobox', { name: 'Selection model' }).selectOption({ label: customModel.name });
      await settings.getByRole('link', { name: 'Custom prompts' }).click();
    }
    const sent: Request[] = [];
    const late = Promise.withResolvers<void>();
    extension.mockModel(customModel.baseUrl, async request => {
      sent.push(request);
      const input = await selectionRequest(request);
      await late.promise;
      return selectionResult(input, '过时的译文');
    });
    await article.bringToFront();
    await article.locator('p').selectText();
    await extension.shortcut('U');
    try {
      await expect.poll(() => sent[0]?.signal.aborted).toBe(false);
      const input = await selectionRequest(sent[0]!);
      expect(input).toMatchObject({ mode, text });
      expect(input).not.toHaveProperty('prompt');
      await editPrompt(settings, 'Manual', { body: revised });
      await addTerm(settings, 'Japanese');
      expect(sent[0]!.signal.aborted).toBe(false);
      await addTerm(settings);
      await expect.poll(() => sent[0]?.signal.aborted).toBe(true);
    } finally {
      late.resolve();
    }
    await article.bringToFront();
    const dialog = article.getByRole('dialog');
    await expect(dialog.getByRole('alert')).toContainText(/changed.*select/i);
    await expect(dialog.getByRole('button', { name: 'Retry' })).toHaveCount(0);
    await expect(dialog).not.toContainText('过时的译文');
    await expect(article.locator('p')).toHaveText(text);
    expect(sent).toHaveLength(1);
  });
}
