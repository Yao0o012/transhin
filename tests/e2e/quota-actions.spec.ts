import type { Page } from '@playwright/test';
import { expect, test, type Extension } from './extension';
import { customModel, notes, openSettings, saveModel } from './models';
import { singleParagraph, translationRequest } from './reading';
import { allowModel, readingRequest, selectionArticle, selectionButton, selectionRequest } from './selection';

async function independentSelection(extension: Extension, article: Page) {
  const settings = await openSettings(extension, article);
  await settings.getByRole('button', { name: 'Add model' }).click();
  await saveModel(settings, notes);
  await allowModel(extension, settings, notes);
  await settings.getByRole('link', { name: 'Advanced' }).click();
  await settings.getByRole('combobox', { name: 'Selection model' }).selectOption({ label: notes.name });
  return settings;
}

async function limits(settings: Page, page: number, day: number) {
  await settings.bringToFront();
  await settings.getByRole('link', { name: 'Usage and performance' }).click();
  await settings.getByLabel('Tokens per page').fill(String(page));
  await settings.getByLabel('Tokens per day').fill(String(day));
  await settings.getByRole('button', { name: 'Save token limits' }).click();
  await expect(settings.getByText('Token limits saved')).toBeVisible();
}

function billed(content: string, total: number) {
  return Response.json({ usage: { total_tokens: total }, choices: [{ message: { content } }] });
}

test('D37 · the full page and an independent lookup share a cap until the reader raises it and retries', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Solar <span>wind</span> rises.</p>');
  const settings = await independentSelection(extension, article);
  await limits(settings, 1000, 10000);
  const sent: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const { id, text } = singleParagraph((await translationRequest(request)).paragraphs);
    sent.push(text);
    return billed(JSON.stringify({ translations: [{ id, text: '太阳风增强。' }] }), 1000);
  });
  extension.mockModel(notes.baseUrl, async request => {
    const { id, mode, text } = await selectionRequest(request);
    sent.push(text);
    return billed(JSON.stringify({ id, mode, text: '风' }), 25);
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await expect(popup.getByText('1 completed')).toBeVisible();
  await popup.close();
  await article.locator('p > span').first().selectText();
  await selectionButton(article).click();
  const dialog = article.getByRole('dialog');
  await expect(dialog).toContainText(/Page limit.*Usage and performance/);
  const origins = [new URL(notes.baseUrl).origin + '/*'];
  expect(await settings.evaluate(origins => chrome.permissions.remove({ origins }), origins)).toBe(true);
  await limits(settings, 10000, 10000);
  expect(await settings.evaluate(origins => chrome.permissions.request({ origins }), origins)).toBe(true);
  const reopened = await extension.openPopup(article);
  for (const name of ['This page', 'Today']) {
    const scope = reopened.getByRole('region', { name, exact: true });
    await expect(scope).toContainText('1000 tokens');
    await expect(scope).toContainText('Reserved 0');
    await expect(scope).toContainText('Model requests 1');
  }
  await reopened.close();
  await expect(dialog.getByRole('alert')).toContainText('Page limit');
  expect(sent).toEqual(['Solar wind rises.']);
  await dialog.getByRole('button', { name: 'Retry' }).click();
  await expect(dialog).toContainText('风');
  const after = await extension.openPopup(article);
  for (const name of ['This page', 'Today']) {
    const scope = after.getByRole('region', { name, exact: true });
    await expect(scope).toContainText('1025 tokens');
    await expect(scope).toContainText('Model requests 2');
  }
  expect(sent).toEqual(['Solar wind rises.', 'wind']);
});

test('D28/D30/D37 · samples skip the page limit and cache, a daily refusal never replays or blocks model lists', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Private phrase.</p>');
  const settings = await openSettings(extension, article);
  await limits(settings, 1, 300);
  const sent: string[] = [];
  let estimate = 0;
  extension.mockModel(customModel.baseUrl, async request => {
    if (request.method === 'GET') {
      sent.push('list');
      return Response.json({ data: [{ id: 'fresh-list' }] });
    }
    const { messages } = await request.json();
    sent.push(messages[1].content);
    if (sent.length === 1) return billed('早安', 300);
    estimate = Math.ceil(Buffer.byteLength(JSON.stringify(messages)) / 3);
    return Response.json({ choices: [{ message: { content: '早上好' } }] });
  });
  const models = settings.getByRole('link', { name: 'Models' });
  const sample = settings.getByRole('button', { name: 'Test translation' });
  await models.click();
  await sample.click();
  await expect(settings.getByText('早安')).toBeVisible();
  await sample.click();
  await expect(settings.getByRole('alert')).toContainText(/Daily limit.*Usage and performance/);
  await settings.getByRole('button', { name: 'Load models' }).click();
  await expect(settings.getByLabel('Available models')).toContainText('fresh-list');
  await limits(settings, 1, 1000);
  const today = settings.getByRole('region', { name: 'Today', exact: true });
  await expect(today).toContainText('300 tokens');
  await expect(today).toContainText('Reserved 0');
  await expect(today).toContainText('Test translations 1');
  await models.click();
  expect(sent).toEqual(['Good morning.', 'list']);
  await sample.click();
  await expect(settings.getByText('早上好')).toBeVisible();
  await settings.getByRole('link', { name: 'Usage and performance' }).click();
  await expect(today).toContainText('Input ' + estimate + ' (' + estimate + ' estimated)');
  await expect(today).toContainText('Output 3 (3 estimated)');
  await expect(today).toContainText((303 + estimate) + ' tokens');
  await expect(today).toContainText('Test translations 2');
  const popup = await extension.openPopup(article);
  const page = popup.getByRole('region', { name: 'This page' });
  await expect(page).toContainText(/^This page0 tokens/);
  await expect(page).toContainText('Reserved 0');
  expect(sent).toEqual(['Good morning.', 'list', 'Good morning.']);
});

test('D30/D34 · independent phrase and sample compete for the daily balance in either order without replay', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Solar wind</p><p>Polar wind</p>');
  const settings = await independentSelection(extension, article);
  const sent: string[] = [];
  const releaseLookup = Promise.withResolvers<void>();
  const releaseSample = Promise.withResolvers<void>();
  let input = 0, output = 0, sampleReservation = 0;
  extension.mockModel(notes.baseUrl, async request => {
    const { id, mode, text } = await selectionRequest(request);
    sent.push(text);
    input = Math.ceil(Buffer.byteLength(JSON.stringify((await request.json()).messages)) / 3);
    const content = JSON.stringify({ id, mode, text: '选区译文' });
    output = Math.ceil(Buffer.byteLength(content) / 3);
    await releaseLookup.promise;
    return Response.json({ choices: [{ message: { content } }] });
  });
  extension.mockModel(customModel.baseUrl, async request => {
    const { messages } = await request.json();
    sent.push(messages[1].content);
    sampleReservation = 2 * Math.ceil(Buffer.byteLength(JSON.stringify(messages)) / 3);
    await releaseSample.promise;
    return billed('早上好', 12);
  });
  const dialog = article.getByRole('dialog');
  const sample = settings.getByRole('button', { name: 'Test translation' });
  const today = settings.getByRole('region', { name: 'Today', exact: true });
  try {
    await article.bringToFront();
    await article.locator('p').first().selectText();
    await selectionButton(article).click();
    await expect.poll(() => sent).toEqual(['Solar wind']);
    await limits(settings, 10000, 2 * input);
    await expect(today).toContainText('Reserved ' + 2 * input);
    const stored = await settings.evaluate(async () => {
      const session = await chrome.storage.session.get();
      return [await chrome.storage.local.get('usage'), ...Object.entries(session).filter(([key]) => key.startsWith('usage'))];
    });
    expect(JSON.stringify(stored)).not.toMatch(/Solar wind|reader\.test|private-token|synthetic-notes-key/);
    await settings.getByRole('link', { name: 'Models' }).click();
    await sample.click();
    await expect(settings.getByRole('alert')).toContainText('Daily limit');
    releaseLookup.resolve();
    await article.bringToFront();
    await expect(dialog).toContainText('选区译文');
    await article.keyboard.press('Escape');
    // Allow either call alone. The margin covers the variable-width random selection id.
    await limits(settings, 10000, input + output + 2 * input + 24);
    await expect(today).toContainText('Input ' + input + ' (' + input + ' estimated)');
    await expect(today).toContainText('Output ' + output + ' (' + output + ' estimated)');
    await expect(today).toContainText('Test translations 0');
    await settings.getByRole('link', { name: 'Models' }).click();
    expect(sent).toEqual(['Solar wind']);
    await sample.click();
    await expect.poll(() => sent).toEqual(['Solar wind', 'Good morning.']);
    const popup = await extension.openPopup(article);
    await expect(popup.getByRole('region', { name: 'Today' })).toContainText('Reserved ' + sampleReservation);
    await expect(popup.getByRole('region', { name: 'This page' })).toContainText('Reserved 0');
    await popup.close();
    await article.locator('p').last().selectText();
    await selectionButton(article).click();
    await expect(dialog.getByRole('alert')).toContainText(/Daily limit.*Usage and performance/);
  } finally {
    releaseSample.resolve();
    releaseLookup.resolve();
  }
  await expect(settings.getByText('早上好')).toBeVisible();
  const after = await extension.openPopup(article);
  await expect(after.getByRole('region', { name: 'Today' })).toContainText((input + output + 12) + ' tokens');
  await expect(after.getByRole('region', { name: 'This page' })).toContainText((input + output) + ' tokens');
  await after.close();
  await expect(dialog.getByRole('alert')).toContainText('Daily limit');
  expect(sent).toEqual(['Solar wind', 'Good morning.']);
  await dialog.getByRole('button', { name: 'Retry' }).click();
  await expect(dialog).toContainText('选区译文');
  expect(sent).toEqual(['Solar wind', 'Good morning.', 'Polar wind']);
});

test('D37 · automatic and manual retries check both limits again after a billed service failure', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Polar wind</p>');
  const settings = await openSettings(extension, article);
  await limits(settings, 1000, 1000);
  const sent: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    sent.push((await request.json()).messages[1].content);
    return Response.json({ usage: { total_tokens: 1000 } }, { status: 503 });
  });
  await settings.getByRole('link', { name: 'Preferences' }).click();
  await settings.getByLabel('Interface language').selectOption('zh-CN');
  await settings.getByRole('link', { name: '模型', exact: true }).click();
  await article.bringToFront();
  await article.locator('p').selectText();
  await article.getByRole('button', { name: '翻译选中文本' }).click();
  const dialog = article.getByRole('dialog');
  await expect(dialog.getByRole('alert')).toContainText(/单页和每日额度不足.*用量与性能/);
  expect(sent).toHaveLength(1);
  await dialog.getByRole('button', { name: '重试' }).click();
  await expect(dialog.getByRole('alert')).toContainText('单页和每日额度不足');
  await settings.bringToFront();
  await settings.getByRole('button', { name: '测试翻译' }).click();
  await expect(settings.getByRole('alert')).toContainText(/今天.*用量与性能.*重新试译/);
  await settings.getByRole('link', { name: '用量与性能' }).click();
  const today = settings.getByRole('region', { name: '今日', exact: true });
  await expect(today).toContainText('1000 Token');
  await expect(today).toContainText('模型请求 1 次');
  await expect(today).toContainText('试译 0 次');
  expect(sent).toHaveLength(1);
});

test('D37 · raising local limits never clears account stops or a provider cooldown', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Read this phrase.</p>');
  const settings = await openSettings(extension, article);
  await limits(settings, 10000, 1000);
  const sent: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const value = (await request.json()).messages[1].content;
    sent.push(value === 'Good morning.' ? value : JSON.parse(value).text);
    if (sent.length === 1) return Response.json({ usage: { total_tokens: 1000 } }, { status: 401 });
    if (sent.length === 2) return billed('早安', 12);
    if (sent.length === 3) return Response.json({ usage: { total_tokens: 988 } }, { status: 402 });
    return Response.json({ usage: { total_tokens: 1000 } }, { status: 429, headers: { 'Retry-After': '120' } });
  });
  async function select() {
    await article.bringToFront();
    if (await dialog.isVisible()) await dialog.getByRole('button', { name: 'Close' }).click();
    await article.locator('p').selectText();
    await extension.shortcut('U');
  }
  const dialog = article.getByRole('dialog');
  const models = settings.getByRole('link', { name: 'Models' });
  const sample = settings.getByRole('button', { name: 'Test translation' });
  const alert = settings.getByRole('alert');
  await select();
  await expect(dialog).toContainText('API key');
  await settings.bringToFront();
  await models.click();
  await sample.click();
  await expect(alert).toContainText('Daily limit');
  await limits(settings, 10000, 2000);
  await select();
  await expect(dialog).toContainText('API key');
  expect(sent).toEqual(['Read this phrase.']);
  await settings.bringToFront();
  await models.click();
  await sample.click();
  await expect(settings.getByText('早安')).toBeVisible();
  await sample.click();
  await expect(alert).toContainText('balance');
  await sample.click();
  await expect(alert).toContainText('Daily limit');
  await limits(settings, 10000, 3000);
  await select();
  await expect(dialog).toContainText('balance');
  await settings.bringToFront();
  await models.click();
  await sample.click();
  await expect(alert).toContainText('Rate limit');
  await limits(settings, 10000, 4000);
  await models.click();
  await sample.click();
  await expect(alert).toContainText('Rate limit');
  await settings.getByRole('link', { name: 'Usage and performance' }).click();
  const today = settings.getByRole('region', { name: 'Today', exact: true });
  await expect(today).toContainText('3000 tokens');
  await expect(today).toContainText('Test translations 3');
  await expect(today).toContainText('Reserved 0');
  expect(sent).toEqual(['Read this phrase.', 'Good morning.', 'Good morning.', 'Good morning.']);
});

test('D32 · retranslation, new text, an anchor and restart share the article cap until navigation', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p id="note">Solar wind</p>');
  const settings = await independentSelection(extension, article);
  await limits(settings, 3025, 20000);
  const sent: string[] = [];
  for (const model of [customModel, notes]) {
    extension.mockModel(model.baseUrl, async request => {
      const input = await readingRequest(request);
      if ('paragraphs' in input) {
        sent.push(model.name + ' ' + input.paragraphs.map(p => p.text).join(' '));
        const translations = input.paragraphs.map(({ id, text }) => ({ id, text: '译 ' + text }));
        return billed(JSON.stringify({ translations }), 1000);
      }
      const { id, mode, text } = input;
      sent.push(model.name + ' lookup ' + text);
      return billed(JSON.stringify({ id, mode, text: '太阳风' }), 25);
    });
  }
  await article.bringToFront();
  await article.locator('p').selectText();
  await selectionButton(article).click();
  await expect(article.getByRole('dialog')).toContainText('太阳风');
  await article.keyboard.press('Escape');
  const popup = await extension.openPopup(article);
  const start = popup.getByRole('button', { name: 'Translate this page' });
  const page = popup.getByRole('region', { name: 'This page' });
  const today = popup.getByRole('region', { name: 'Today' });
  await start.click();
  await expect(page).toContainText('1025 tokens');
  await popup.getByRole('combobox', { name: 'Model', exact: true }).selectOption({ label: notes.name });
  await popup.getByRole('button', { name: 'Retranslate' }).click();
  await expect(page).toContainText('2025 tokens');
  await expect(popup.getByText('1 completed')).toBeVisible();
  await article.evaluate(() => {
    location.hash = 'note';
    document.body.insertAdjacentHTML('beforeend', '<hr><p>New text</p>');
  });
  await expect(page).toContainText('3025 tokens');
  await expect(popup.getByText('2 completed')).toBeVisible();
  await popup.getByRole('button', { name: 'Restore original' }).click();
  await popup.getByRole('combobox', { name: 'Target language' }).selectOption('French');
  await start.click();
  await expect(popup.getByRole('alert')).toContainText('Page limit');
  await expect(today).toContainText('3025 tokens');
  await expect(page).toContainText('Available 0');
  expect(sent).toEqual(['Notes lookup Solar wind', 'Reading Solar wind', 'Notes Solar wind', 'Notes New text']);
  let total = 3025;
  for (const url of ['/chapter', '?chapter=2', '#/third']) {
    await article.evaluate(url => {
      history.pushState({}, '', url);
      const paragraph = document.createElement('p');
      paragraph.textContent = 'New article ' + url;
      document.body.replaceChildren(paragraph);
    }, url);
    await expect(page).toContainText(/^This page0 tokens/);
    await expect(page).toContainText('Available 3025');
    await expect(today).toContainText(total + ' tokens');
    await start.click();
    await expect(page).toContainText('1000 tokens');
    total += 1000;
    await expect(today).toContainText(total + ' tokens');
    await expect(popup.getByText('1 completed')).toBeVisible();
  }
  await popup.close();
  await article.reload();
  const fresh = await extension.openPopup(article);
  await expect(fresh.getByRole('region', { name: 'This page' })).toContainText('Available 3025');
  await expect(fresh.getByRole('region', { name: 'Today' })).toContainText('6025 tokens');
  expect(sent.slice(4)).toEqual(['Notes New article /chapter', 'Notes New article ?chapter=2', 'Notes New article #/third']);
});
