// B06/B07/B12: real selection, dialog, clipboard and toolbar against a local model.
// Observe what readers see and what the service receives, not internal reader state.
import { expect, test } from './extension';
import { serial, completion, translated, singleParagraph } from './reading';
import { customModel, openSettings, saveModel } from './models';
import { allowModel, readingRequest, selectionRequest, selectionArticle, selectionButton, selectionResult } from './selection';

test('B07 · only the open dialog consumes Escape and an outside click closes it without stealing the click', async ({ extension }) => {
  const article = await selectionArticle(extension, `
    <p>First phrase.</p><p>Second phrase.</p>
    <button onmousedown="event.preventDefault()" onclick="this.textContent='Clicked'">Outside</button>
    <output>0</output>
    <script>document.addEventListener('keydown', e => {
      if (e.key === 'Escape') document.querySelector('output').value++;
    })</script>`);
  extension.mockModel(customModel.baseUrl, async request => {
    const input = await selectionRequest(request);
    return selectionResult(input, 'Translation ready.');
  });
  const dialog = article.getByRole('dialog');
  await article.getByText('First phrase.').selectText();
  await selectionButton(article).click();
  await expect(dialog).toContainText('Translation ready.');
  await article.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(article.locator('output')).toHaveText('0');
  await article.keyboard.press('Escape');
  await expect(article.locator('output')).toHaveText('1');

  await article.getByText('Second phrase.').selectText();
  await selectionButton(article).click();
  await expect(dialog).toContainText('Translation ready.');
  await article.getByRole('button', { name: 'Outside' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(article.getByRole('button', { name: 'Clicked' })).toBeVisible();
});

test('B06 · keyboard users can scroll and copy a long result at the edge of the viewport', async ({ extension }) => {
  const article = await selectionArticle(extension,
    '<p style="position:fixed;right:0;bottom:0;margin:0">A long phrase.</p>');
  await article.setViewportSize({ width: 390, height: 420 });
  const result = '首行。\n' + '仅复制展示的译文。'.repeat(100) + '末行。';
  extension.mockModel(customModel.baseUrl, async request => {
    const input = await selectionRequest(request);
    return selectionResult(input, result);
  });
  await article.getByText('A long phrase.').selectText();
  const button = selectionButton(article);
  await expect(button).toBeInViewport({ ratio: 1 });
  await button.press('Enter');
  const dialog = article.getByRole('dialog');
  await expect(dialog).toContainText('末行。');
  await expect(dialog).toBeInViewport({ ratio: 1 });
  await article.setViewportSize({ width: 280, height: 320 });
  await expect(dialog).toBeInViewport({ ratio: 1 });
  const output = dialog.getByText(/首行。/);
  await output.press('PageDown');
  await expect.poll(() => output.evaluate(node => node.scrollTop)).toBeGreaterThan(0);

  await extension.context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://reader.test' });
  await article.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Copy' })).toBeFocused();
  await article.keyboard.press('Enter');
  await expect(dialog).toContainText('Copied');
  expect(await article.evaluate(() => navigator.clipboard.readText())).toBe(result);
  await expect(dialog).toBeInViewport({ ratio: 1 });
  await article.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeFocused();
  await article.keyboard.press('Space');
  await expect(dialog).toHaveCount(0);
  expect(extension.requests.filter(url => url.startsWith('POST'))).toHaveLength(1);
});

test('B06 · denied clipboard access keeps the result available for manual selection', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Copy this.</p><p>New phrase.</p>');
  await extension.context.grantPermissions([], { origin: 'https://reader.test' });
  const result = 'Select this text manually.';
  extension.mockModel(customModel.baseUrl, async request => {
    const input = await selectionRequest(request);
    return selectionResult(input, result);
  });
  await article.getByText('Copy this.').selectText();
  await selectionButton(article).click();
  const dialog = article.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Copy' }).click();
  await expect(dialog).toContainText(/copy failed.*manually/i);
  await dialog.getByText(result).selectText();
  await expect.poll(() => article.evaluate(() => getSelection()?.toString())).toBe(result);
  await expect(dialog).toBeVisible();
  await expect(selectionButton(article)).toHaveCount(0);
  await article.getByText('New phrase.').selectText();
  await expect(dialog).toHaveCount(0);
  await expect(selectionButton(article)).toBeVisible();
  expect(extension.requests.filter(url => url.startsWith('POST'))).toHaveLength(1);
});

test('B12 · retry only the malformed selection while the page is running, then look up again paused and cancelled', async ({ extension }) => {
  const phrases = ['First phrase.', 'Second phrase.', 'Third phrase.'];
  // Keep the page on a single slot and give lookups their own model so
  // they can run while the only page connection is intentionally held.
  const article = await selectionArticle(extension, phrases.map(phrase => '<p>' + phrase + '</p>').join('<hr>'), serial.model);
  const settings = await openSettings(extension, article);
  const lookup = { ...customModel, name: 'Lookup' };
  await settings.getByRole('button', { name: 'Add model' }).click();
  await saveModel(settings, lookup);
  await allowModel(extension, settings, lookup);
  await settings.getByRole('link', { name: 'Advanced' }).click();
  await settings.getByRole('combobox', { name: 'Selection model' }).selectOption({ label: lookup.name });
  await settings.close();
  const sent: string[] = [];
  const pages: string[] = [];
  let pageRequest: Request | undefined;
  const release = Promise.withResolvers<void>();
  const markup = '<script>document.body.remove()</script>译文。';
  extension.mockModel(serial.model.baseUrl, async request => {
    const input = await readingRequest(request);
    if (!('paragraphs' in input)) throw new Error('Unexpected lookup at the page model');
    pages.push(singleParagraph(input.paragraphs).text);
    pageRequest = request;
    await release.promise;
    return translated([]);
  });
  extension.mockModel(lookup.baseUrl, async request => {
    const input = await selectionRequest(request);
    sent.push(input.text);
    if (sent.length === 1) {
      const echo = JSON.stringify({ id: input.id, mode: input.mode, text: customModel.apiKey });
      return completion(echo.replace('synthetic', '\\u0073ynthetic'));
    }
    return selectionResult(input, markup);
  });

  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await expect(popup.getByText('3 pending')).toBeVisible();
  await popup.close();
  await expect.poll(() => pages).toEqual(['First phrase.']);
  const dialog = article.getByRole('dialog');
  for (const [index, phrase] of phrases.entries()) {
    await article.getByText(phrase).selectText();
    await selectionButton(article).click();
    if (index === 0) {
      await expect(dialog.getByRole('alert')).toBeVisible();
      await expect(dialog).not.toContainText(customModel.apiKey);
      const retry = dialog.getByRole('button', { name: 'Retry' });
      await expect(retry).toBeVisible();
      await retry.evaluate(el => (el as HTMLButtonElement).click());
      await expect(retry).toBeVisible();
      await retry.press('Enter');
    }
    await expect(dialog).toContainText(markup);
    await expect(dialog.getByRole('button', { name: 'Retry' })).toHaveCount(0);
    if (index !== 2) await dialog.getByRole('button', { name: 'Close' }).click();

    const panel = await extension.openPopup(article);
    await expect(panel.getByText(['Translating', 'Paused', 'Cancelled'][index]!, { exact: true })).toBeVisible();
    await expect(panel.getByText(index === 2 ? '3 cancelled' : '3 pending')).toBeVisible();
    await expect.poll(() => pageRequest?.signal.aborted).toBe(index === 2);
    await panel.getByRole('button', { name: ['Pause', 'Cancel', 'Restore original'][index]! }).click();
    if (index !== 2) await expect(panel.getByText(index ? 'Cancelled' : 'Paused', { exact: true })).toBeVisible();
    await panel.close();
  }
  await expect(dialog).toHaveCount(0);
  await expect(selectionButton(article)).toHaveCount(0);
  release.resolve();
  expect(pages).toEqual(['First phrase.']);
  expect(sent).toEqual(['First phrase.', ...phrases]);
});

test('B09/B12 · a retry never sends an old selection after changing its target or credentials', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>First phrase.</p><p>Second phrase.</p>');
  const sent: string[][] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const input = await selectionRequest(request);
    sent.push([input.text, input.target, request.headers.get('authorization')!]);
    return completion('malformed');
  });
  const dialog = article.getByRole('dialog');
  const retry = dialog.getByRole('button', { name: 'Retry' });
  for (const phrase of ['First phrase.', 'Second phrase.']) {
    await article.getByText(phrase).selectText();
    await selectionButton(article).click();
    await expect(retry).toBeVisible();
    if (phrase === 'First phrase.') {
      const popup = await extension.openPopup(article);
      await popup.getByRole('combobox', { name: 'Target language' }).selectOption('French');
      await popup.close();
    } else {
      const settings = await openSettings(extension, article);
      await settings.getByRole('button', { name: 'Edit Reading' }).click();
      await saveModel(settings, { ...customModel, apiKey: 'synthetic-replacement-key' });
      await settings.close();
    }
    await retry.click();
    await expect(dialog.getByRole('alert')).toContainText(/changed.*select/i);
    await expect(retry).toHaveCount(0);
  }
  expect(sent).toEqual([
    ['First phrase.', 'Simplified Chinese', 'Bearer synthetic-reading-key'],
    ['Second phrase.', 'French', 'Bearer synthetic-reading-key'],
  ]);
});

test('B06 · dialog follows system colors, then respects the chosen language and theme', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>First phrase.</p><p>Second phrase.</p><p>Third phrase.</p>');
  const release = Promise.withResolvers<void>();
  extension.mockModel(customModel.baseUrl, async request => {
    const input = await selectionRequest(request);
    if (input.text === 'Second phrase.') await release.promise;
    return selectionResult(input, '译文。');
  });
  await article.emulateMedia({ colorScheme: 'dark' });
  await article.getByText('First phrase.').selectText();
  await selectionButton(article).click();
  const dialog = article.getByRole('dialog');
  await expect(dialog).toContainText('Copy');
  const dark = /^rgb\(\d{1,2}, \d{1,2}, \d{1,2}\)$/;
  const light = /^rgb\(2\d\d, 2\d\d, 2\d\d\)$/;
  await expect(dialog).toHaveCSS('background-color', dark);
  await article.emulateMedia({ colorScheme: 'light' });
  await expect(dialog).toHaveCSS('background-color', light);
  await article.keyboard.press('Escape');

  const settings = await openSettings(extension, article);
  await settings.getByRole('link', { name: 'Preferences' }).click();
  await settings.getByRole('radio', { name: 'Dark' }).check();
  await settings.getByRole('combobox', { name: 'Interface language' }).selectOption('zh-CN');
  await expect(settings.getByRole('radio', { name: '深色' })).toBeChecked();
  await article.bringToFront();
  await article.getByText('Second phrase.').selectText();
  const translate = article.getByRole('button', { name: '翻译选中文本' });
  await expect(translate).toBeVisible();
  await translate.click();
  await expect(dialog).toContainText('正在翻译');
  await expect(dialog).toHaveCSS('background-color', dark);
  release.resolve();
  await expect(dialog.getByRole('button', { name: '复制' })).toBeVisible();
  await dialog.getByRole('button', { name: '关闭' }).click();

  await settings.bringToFront();
  await settings.getByRole('radio', { name: '浅色' }).check();
  await article.bringToFront();
  await article.emulateMedia({ colorScheme: 'dark' });
  await article.getByText('Third phrase.').selectText();
  await translate.click();
  await expect(dialog).toContainText('复制');
  await expect(dialog).toHaveCSS('background-color', light);
});

test('B07 · rapid double click sends once and a late reply cannot replace the next selection', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Request A.</p><p>Request B.</p>');
  const sent: string[] = [];
  const release = Promise.withResolvers<void>();
  const returned = Promise.withResolvers<void>();
  let first: Request | undefined;
  extension.mockModel(customModel.baseUrl, async request => {
    const input = await selectionRequest(request);
    sent.push(input.text);
    if (input.text === 'Request A.') {
      first = request;
      await release.promise;
      returned.resolve();
      return selectionResult(input, 'Late reply A.');
    }
    return selectionResult(input, 'Latest reply B.');
  });
  const dialog = article.getByRole('dialog');
  await article.getByText('Request A.').selectText();
  await selectionButton(article).dblclick();
  await expect(dialog).toContainText('Translating');
  await expect.poll(() => sent).toEqual(['Request A.']);
  await article.getByText('Request B.').selectText();
  await selectionButton(article).click();
  await expect(dialog).toContainText('Latest reply B.');
  await expect.poll(() => first?.signal.aborted).toBe(true);
  release.resolve();
  await returned.promise;
  await expect(dialog).toHaveCount(1);
  await expect(dialog).toContainText('Latest reply B.');
  await article.getByText('Request B.').evaluate(node => { node.textContent = 'Rewritten source.'; });
  await expect(dialog).toHaveCount(0);
  expect(sent).toEqual(['Request A.', 'Request B.']);
});

test('B03/B06 · copying a retried word includes the displayed meanings and excludes controls', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>The client opens a <em>port</em>.</p>');
  const sent: string[][] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const { id, mode, text, sentence } = await selectionRequest(request);
    sent.push([mode, text, sentence!]);
    if (sent.length === 1) return completion('malformed');
    return completion(JSON.stringify({ id, mode, text: '端口', alternatives: ['港口'] }));
  });
  await article.locator('em').selectText();
  await selectionButton(article).click();
  const dialog = article.getByRole('dialog');
  await dialog.getByRole('alert').selectText();
  await dialog.getByRole('button', { name: 'Retry' }).click();
  const result = 'In this sentence\n端口\nOther common meanings\n港口';
  await expect(dialog).toContainText(result);
  await extension.context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://reader.test' });
  await dialog.getByRole('button', { name: 'Copy' }).click();
  await expect(dialog).toContainText('Copied');
  expect(await article.evaluate(() => navigator.clipboard.readText())).toBe(result);
  expect(sent).toEqual([
    ['word', 'port', 'The client opens a port.'],
    ['word', 'port', 'The client opens a port.'],
  ]);
});
