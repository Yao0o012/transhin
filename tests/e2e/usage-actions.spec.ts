import type { Page } from '@playwright/test';
import { cacheEntries } from './cache';
import { allowIncognito, expect, test } from './extension';
import { addTerm } from './glossary';
import { customModel, notes, openSettings, saveModel } from './models';
import { translationRequest } from './reading';
import { allowModel, selectionArticle, selectionButton, selectionRequest } from './selection';

function summary(page: Page, name: 'This page' | 'Today') {
  return page.getByRole('region', { name, exact: true });
}

function billed(content: string, input: number, output: number) {
  return Response.json({
    usage: { prompt_tokens: input, completion_tokens: output },
    choices: [{ message: { content } }],
  });
}

test('D29 · a failed phrase and a manual retry each charge the current article and today', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Solar wind</p>');
  const sent: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const { id, mode, text } = await selectionRequest(request);
    sent.push(text);
    return sent.length === 1 ? billed('invalid', 12, 2) : billed(JSON.stringify({ id, mode, text: '太阳风' }), 13, 4);
  });
  await article.locator('p').selectText();
  await selectionButton(article).click();
  const dialog = article.getByRole('dialog');
  await expect(dialog).toContainText('Translation failed');
  const first = await extension.openPopup(article);
  for (const name of ['This page', 'Today'] as const) {
    await expect(summary(first, name)).toContainText('14 tokens');
    await expect(summary(first, name)).toContainText('Model requests 1');
    await expect(summary(first, name)).toContainText('Successful selections 0');
  }
  await first.close();
  await dialog.getByRole('button', { name: 'Retry' }).click();
  await expect(dialog).toContainText('太阳风');
  const second = await extension.openPopup(article);
  for (const name of ['This page', 'Today'] as const) {
    await expect(summary(second, name)).toContainText('31 tokens');
    await expect(summary(second, name)).toContainText('Input 25');
    await expect(summary(second, name)).toContainText('Output 6');
    await expect(summary(second, name)).toContainText('Model requests 2');
    await expect(summary(second, name)).toContainText('Successful selections 1');
    await expect(summary(second, name)).toContainText('Cache hits 0 · Queries 1');
  }
  expect(sent).toEqual(['Solar wind', 'Solar wind']);
});

test('D28 · reading, a word lookup and a test translation share today’s total, model lists are free', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>A <span>star</span> rises.</p><p>The moon sets.</p><p>The sky clears.</p>');
  const sent: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    if (request.method === 'GET') {
      sent.push('list');
      return Response.json({ data: [{ id: 'fresh-list' }] });
    }
    const value = (await request.clone().json()).messages[1].content;
    if (value === 'Good morning.') {
      sent.push(value);
      return billed('早安', 10, 2);
    }
    if (JSON.parse(value).paragraphs) {
      const { paragraphs } = await translationRequest(request);
      sent.push(...paragraphs.map(p => p.text));
      const translations = paragraphs.map(({ id }, i) => ({ id, text: '译文' + i }));
      return billed(JSON.stringify({ translations }), 120, 30);
    }
    const { id, mode, text } = await selectionRequest(request);
    sent.push(mode + ' ' + text);
    return billed(JSON.stringify({ id, mode, text: '星星' }), 20, 5);
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await expect(panel.getByText('3 completed')).toBeVisible();
  await expect(summary(panel, 'This page')).toContainText('150 tokens');
  await expect.poll(async () => (await cacheEntries(panel)).length).toBe(3);
  await panel.getByRole('button', { name: 'Restore original' }).click();
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await expect(panel.getByText('3 completed')).toBeVisible();
  await expect(summary(panel, 'This page')).toContainText('150 tokens');
  await expect(summary(panel, 'This page')).toContainText('Model requests 1');
  await panel.close();
  await article.locator('span').first().selectText();
  await selectionButton(article).click();
  await expect(article.getByRole('dialog')).toContainText('星星');
  const settings = await openSettings(extension, article);
  await expect(settings.getByText(/provider may charge/)).toBeVisible();
  await settings.getByRole('button', { name: 'Test translation' }).click();
  await expect(settings.getByText('早安')).toBeVisible();
  await settings.getByRole('button', { name: 'Load models' }).click();
  await expect(settings.getByLabel('Available models')).toContainText('fresh-list');
  await settings.getByRole('link', { name: 'Usage and performance' }).click();
  const reopened = await extension.openPopup(article);
  await expect(reopened.getByText('3 completed')).toBeVisible();
  const page = summary(reopened, 'This page');
  await expect(page).toContainText('Paragraphs 6');
  await expect(page).toContainText('Cache hits 3 · Queries 7');
  await expect(page).toContainText('175 tokens');
  await expect(page).toContainText('Input 140');
  await expect(page).toContainText('Output 35');
  await expect(page).toContainText('Model requests 2');
  await expect(page).not.toContainText('Test translations');
  for (const view of [settings, reopened]) {
    const today = summary(view, 'Today');
    await expect(today).toContainText('Pages 1');
    await expect(today).toContainText('Paragraphs 6');
    await expect(today).toContainText('Cache hits 3 · Queries 7');
    await expect(today).toContainText('187 tokens');
    await expect(today).toContainText('Input 150');
    await expect(today).toContainText('Output 37');
    await expect(today).toContainText('Model requests 3');
    await expect(today).toContainText('Test translations 1');
    await expect(today).toContainText('Successful selections 1');
  }
  expect(sent).toEqual(['A star rises.', 'The moon sets.', 'The sky clears.', 'word star', 'Good morning.', 'list']);
});

test('D37 · a failed test translation counts as a sent sample and does not affect page usage', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Private example.</p>');
  const settings = await openSettings(extension, article);
  const sent: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    sent.push((await request.json()).messages[1].content);
    return sent.length === 1 ? billed('', 14, 0) : billed('早上好', 15, 4);
  });
  const sample = settings.getByRole('button', { name: 'Test translation' });
  await sample.click();
  await expect(settings.getByRole('alert')).toContainText('No complete translation');
  await sample.click();
  await expect(settings.getByText('早上好')).toBeVisible();
  await settings.getByRole('link', { name: 'Usage and performance' }).click();
  const today = summary(settings, 'Today');
  await expect(today).toContainText('33 tokens');
  await expect(today).toContainText('Model requests 2');
  await expect(today).toContainText('Test translations 2');
  await expect(today).toContainText('Pages 0');
  await expect(today).toContainText('Paragraphs 0');
  await expect(today).toContainText('No cache queries');
  await expect(today).toContainText('Successful selections 0');
  const panel = await extension.openPopup(article);
  await expect(summary(panel, 'This page')).toContainText(/^This page0 tokens/);
  await expect(summary(panel, 'This page')).toContainText('Model requests 0');
  await panel.close();
  await settings.bringToFront();
  await settings.getByRole('link', { name: 'Preferences' }).click();
  await settings.getByLabel('Interface language').selectOption('zh-CN');
  await settings.getByRole('link', { name: '用量与性能' }).click();
  const chinese = settings.getByRole('region', { name: '今日', exact: true });
  await expect(chinese).toContainText('模型请求 2 次');
  await expect(chinese).toContainText('划词成功 0 次');
  await expect(chinese).toContainText('试译 2 次');
  await expect(chinese).toContainText('页面 0 页');
  await expect(chinese).toContainText('整页译文 0 段');
  await expect(chinese).toContainText('无缓存查询');
  expect(sent).toEqual(['Good morning.', 'Good morning.']);
});

test('D29/D32 · a local phrase and a multi-paragraph selection each count once across model and tab changes', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Solar wind</p><p id="chapter">Night falls.</p>');
  const settings = await openSettings(extension, article);
  await settings.getByRole('link', { name: 'Glossary' }).click();
  await addTerm(settings, { source: 'Solar wind', translation: '太阳风' });
  await article.bringToFront();
  await article.locator('p').first().selectText();
  await selectionButton(article).click();
  await expect(article.getByRole('dialog')).toContainText('太阳风');
  const initial = await extension.openPopup(article);
  for (const name of ['This page', 'Today'] as const) {
    const scope = summary(initial, name);
    await expect(scope).toContainText('Successful selections 1');
    await expect(scope).toContainText('Model requests 0');
    await expect(scope).toContainText('0 tokens');
  }
  await initial.close();
  await article.keyboard.press('Escape');
  await settings.bringToFront();
  await settings.getByRole('link', { name: 'Models' }).click();
  await settings.getByRole('button', { name: 'Add model' }).click();
  await saveModel(settings, notes);
  await allowModel(extension, settings, notes);
  await settings.getByRole('link', { name: 'Advanced' }).click();
  await settings.getByRole('combobox', { name: 'Selection model' }).selectOption({ label: notes.name });
  await settings.getByRole('link', { name: 'Usage and performance' }).click();
  const sent: string[] = [];
  extension.mockModel(notes.baseUrl, async request => {
    const { id, mode, text } = await selectionRequest(request);
    sent.push(text);
    return billed(JSON.stringify({ id, mode, text: '夜幕降临。\n\n繁星闪烁。' }), 24, 9);
  });
  await article.bringToFront();
  await article.evaluate(() => {
    location.hash = 'chapter';
    const first = document.querySelector('#chapter')!.firstChild!;
    const last = document.body.appendChild(document.createElement('p'));
    last.textContent = 'Stars shine.';
    getSelection()!.setBaseAndExtent(first, 0, last.firstChild!, last.textContent.length);
  });
  await selectionButton(article).click();
  await expect(article.getByRole('dialog')).toContainText('夜幕降临。\n\n繁星闪烁。');
  const panel = await extension.openPopup(article);
  for (const scope of [summary(panel, 'This page'), summary(panel, 'Today'), summary(settings, 'Today')]) {
    await expect(scope).toContainText('Successful selections 2');
    await expect(scope).toContainText('Cache hits 0 · Queries 1');
    await expect(scope).toContainText('Model requests 1');
    await expect(scope).toContainText('33 tokens');
  }
  expect(sent).toEqual(['Night falls.\n\nStars shine.']);
  expect(extension.requests.filter(request => request.startsWith('POST'))).toEqual(['POST ' + notes.baseUrl + '/chat/completions']);
  await panel.close();
  await article.reload();
  const fresh = await extension.openPopup(article);
  await expect(summary(fresh, 'This page')).toContainText(/^This page0 tokens/);
  await expect(summary(fresh, 'This page')).toContainText('Successful selections 0');
  await expect(summary(fresh, 'Today')).toContainText('Successful selections 2');
  await expect(summary(fresh, 'Today')).toContainText('33 tokens');
});

test('D32 · a word reply arriving during a route change counts today without a successful selection', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Former</p>');
  const settings = await openSettings(extension, article);
  await settings.getByRole('link', { name: 'Usage and performance' }).click();
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  extension.mockModel(customModel.baseUrl, async request => {
    const { id, mode, text } = await selectionRequest(request);
    expect(text).toBe('Former');
    started.resolve();
    await release.promise;
    return billed(JSON.stringify({ id, mode, text: '过去的' }), 27, 6);
  });
  await article.bringToFront();
  await article.locator('p').selectText();
  await selectionButton(article).click();
  await started.promise;
  // The modal holds the reader while the background receives the model's report.
  const opened = article.waitForEvent('dialog');
  const move = article.evaluate(() => {
    alert('Next article');
    history.pushState({}, '', '/other');
    document.querySelector('p')!.textContent = 'Next article.';
  });
  const dialog = await opened;
  try {
    release.resolve();
    await expect(summary(settings, 'Today')).toContainText('33 tokens');
  } finally {
    await dialog.dismiss();
    await move;
  }
  const panel = await extension.openPopup(article);
  await expect(summary(panel, 'This page')).toContainText(/^This page0 tokens/);
  await expect(summary(panel, 'This page')).toContainText('Model requests 0');
  await expect(summary(panel, 'Today')).toContainText('Model requests 1');
  await expect(summary(panel, 'Today')).toContainText('Successful selections 0');
  await expect(summary(panel, 'Today')).toContainText('Cache hits 0 · Queries 1');
  await expect(summary(panel, 'Today')).toContainText('Pages 1');
  await expect(summary(panel, 'This page')).toContainText('No cache queries');
  await expect(article.getByRole('dialog')).toHaveCount(0);
  await expect(article.locator('p')).toHaveText('Next article.');
  expect(extension.requests.filter(request => request.startsWith('POST'))).toHaveLength(1);
});

test.describe('D32/D38 · usage from additional windows', () => {
  test.use({ loadAtStartup: true });

  test('only regular lookups and samples persist in the daily summary', async ({ extension }) => {
    await allowIncognito(extension);
    const options = 'chrome-extension://' + extension.id + '/options.html';
    const settings = await extension.context.newPage();
    await settings.goto(options);
    await saveModel(settings);
    await allowModel(extension, settings);
    const sent: string[] = [];
    extension.mockModel('https://reader.test', request => new Response(`<p>${new URL(request.url).pathname.slice(1)}</p>`,
      { headers: { 'Content-Type': 'text/html' } }));
    extension.mockModel(customModel.baseUrl, async request => {
      const value = (await request.json()).messages[1].content;
      if (value === 'Good morning.') {
        sent.push(value);
        return billed('早安', 10, 2);
      }
      const { id, mode, text } = JSON.parse(value);
      sent.push(text);
      return billed(JSON.stringify({ id, mode, text: '已查词' }), text === 'Nightjar' ? 500 : 6, 3);
    });
    await settings.getByRole('button', { name: 'Test translation' }).click();
    await expect(settings.getByText('早安')).toBeVisible();
    await settings.getByRole('link', { name: 'Usage and performance' }).click();
    for (const [label, total, successes] of [['First', 21, 1], ['Second', 30, 2], ['Nightjar', 503, 1]] as const) {
      const url = 'https://reader.test/' + label;
      const incognito = label === 'Nightjar';
      const win = await settings.evaluate(({ url, incognito }) => chrome.windows.create({ url, incognito }), { url, incognito });
      expect(win?.incognito).toBe(incognito);
      const current = () => extension.context.pages().find(item => item.url() === url);
      await expect.poll(() => !!current()).toBe(true);
      const article = current()!;
      const first = await extension.openPopup(article);
      await expect(summary(first, 'This page')).toContainText(/^This page0 tokens/);
      await first.close();
      await article.locator('p').selectText();
      await selectionButton(article).click();
      await expect(article.getByRole('dialog')).toContainText('已查词');
      const panel = await extension.openPopup(article);
      await expect(summary(panel, 'This page')).toContainText(incognito ? '503 tokens' : '9 tokens');
      await expect(summary(panel, 'This page')).toContainText('Successful selections 1');
      const today = summary(panel, 'Today');
      await expect(today).toContainText(`${total} tokens`);
      await expect(today).toContainText(`Successful selections ${successes}`);
      await expect(today).toContainText(`Test translations ${incognito ? 0 : 1}`);
      await expect(summary(settings, 'Today')).toContainText(incognito ? '30 tokens' : `${total} tokens`);
      await panel.close();
    }
    const storage = await settings.evaluate(async () => [
      await chrome.storage.local.get('usage'),
      Object.entries(await chrome.storage.session.get()).filter(([key]) => key.startsWith('usage')),
    ]);
    expect(JSON.stringify(storage)).not.toMatch(/First|Second|Nightjar|reader\.test|已查词|早安|Good morning|synthetic/);
    expect(JSON.stringify(storage[0])).not.toMatch(/:(500|503)(?=[,}])/);
    await extension.restart();
    const reopened = await extension.context.newPage();
    await reopened.goto(options + '#usage');
    const today = summary(reopened, 'Today');
    await expect(today).toContainText('30 tokens');
    await expect(today).toContainText('Model requests 3');
    await expect(today).toContainText('Successful selections 2');
    await expect(today).toContainText('Test translations 1');
    expect(sent).toEqual(['Good morning.', 'First', 'Second', 'Nightjar']);
  });
});
