import type { Page } from '@playwright/test';
import { expect, test, type Extension } from './extension';
import { customModel, notes, openSettings, saveModel } from './models';
import { allowModel, selectionArticle, selectionButton, selectionRequest, selectionResult } from './selection';
import { addPrompt } from './prompts';
import { mockTranslations, modelInput, translated, translationRequest } from './reading';

const original = ['The port is open.', 'It stays open.'];
const story = '<main>' + original.map(text => '<p>' + text + '</p>').join('') + '</main>';

test('C32 · changing the effective prompt during service consent requires a new page invocation', async ({ extension }) => {
  const settings = await openSettings(extension);
  await saveModel(settings);
  await settings.getByRole('link', { name: 'Custom prompts' }).click();
  await addPrompt(settings, 'Terms', 'Use short sentences.');
  const article = extension.context.pages()[0]!;
  await article.route('https://reader.test/**', route => route.fulfill({ contentType: 'text/html', body: story }));
  await article.goto('https://reader.test/manual');
  const sent: unknown[] = [];
  mockTranslations(extension, async ({ paragraphs }, request) => {
    const { prompt } = await modelInput<{ prompt?: string }>(request);
    sent.push({ prompt, text: paragraphs.map(item => item.text), url: request.url });
    return paragraphs.map(({ id, text }) => ({ id, text: 'Translated ' + text }));
  });
  const panel = await extension.openPopup(article);
  const translate = panel.getByRole('button', { name: 'Translate this page' });
  await expect(panel.getByRole('combobox', { name: 'Custom prompt' }).locator('option:checked')).toHaveText(/Off/);
  await translate.click();
  // Keep the native permission dialog open while a second extension view changes the default.
  await settings.getByRole('button', { name: 'Set as default' }).click();
  await expect(panel.getByRole('combobox', { name: 'Custom prompt' }).locator('option:checked')).toHaveText(/Terms/);
  await extension.answerPermission(true);
  await expect(panel.getByRole('alert')).toContainText(/changed/i);
  await expect(translate).toBeEnabled();
  await expect(article.locator('main')).toHaveText(original.join(''));
  expect(sent).toEqual([]);
  await translate.click();
  for (const text of original) await expect(article.getByText('Translated ' + text)).toBeVisible();
  expect(sent).toEqual([{ text: original, prompt: 'Use short sentences.', url: customModel.baseUrl + '/chat/completions' }]);
});

async function enableSiteControls(extension: Extension) {
  const flags = extension.context.pages()[0]!;
  await flags.goto('chrome://flags/#extensions-menu-access-control');
  await flags.locator('#extensions-menu-access-control select').first().selectOption({ label: 'Enabled' });
  await extension.restart();
}

async function blockSite(settings: Page) {
  await settings.goto('chrome://extensions/sitePermissions');
  await settings.bringToFront();
  const add = settings.getByRole('button', { name: /^(添加|Add)$/ });
  await add.first().click();
  await settings.getByRole('textbox').fill('https://reader.test');
  await add.last().click();
  await expect(settings.getByText('https://reader.test')).toBeVisible();
}

async function unblockSite(settings: Page) {
  await settings.bringToFront();
  await settings.getByRole('main').getByRole('button', { name: '', exact: true }).click();
  await settings.getByRole('menuitem', { name: /移除|删除|Remove/ }).click();
  await expect(settings.getByText('https://reader.test')).toHaveCount(0);
}

test('C14/C32 · blocking the site aborts a group and an independent lookup even before returning to the article', async ({ extension }) => {
  await enableSiteControls(extension);
  const article = await selectionArticle(extension, story);
  const settings = await openSettings(extension, article);
  await settings.getByRole('button', { name: 'Add model' }).click();
  await saveModel(settings, notes);
  await allowModel(extension, settings, notes);
  await settings.getByRole('link', { name: 'Advanced' }).click();
  await settings.getByRole('combobox', { name: 'Selection model' }).selectOption({ label: notes.name });
  const sent: string[][] = [];
  const pending: AbortSignal[] = [];
  const release = Promise.withResolvers<void>();
  mockTranslations(extension, async ({ paragraphs }, request) => {
    sent.push(paragraphs.map(item => item.text));
    pending.push(request.signal);
    await release.promise;
    return paragraphs.map(({ id, text }) => ({ id, text: 'Late ' + text }));
  });
  extension.mockModel(notes.baseUrl, async request => {
    const input = await selectionRequest(request);
    sent.push([input.text]);
    pending.push(request.signal);
    await release.promise;
    return selectionResult(input, 'Lookup ' + input.text);
  });
  await article.bringToFront();
  const timeOrigin = await article.evaluate(() => performance.timeOrigin);
  try {
    await extension.shortcut('Y');
    await expect.poll(() => sent).toEqual([original]);
    await article.locator('p').last().selectText();
    await selectionButton(article).click();
    await expect.poll(() => sent).toEqual([original, [original[1]]]);
    expect(pending.map(signal => signal.aborted)).toEqual([false, false]);
    await blockSite(settings);
    await expect.poll(() => pending.map(signal => signal.aborted)).toEqual([true, true]);
  } finally {
    release.resolve();
  }
  await article.bringToFront();
  await expect(article.getByRole('dialog')).toHaveCount(0);
  await expect(article.locator('p')).toHaveText(original);
  await article.locator('p').first().selectText();
  await expect(selectionButton(article)).toHaveCount(0);
  await unblockSite(settings);
  await article.bringToFront();
  await article.waitForTimeout(1250);
  expect(await article.evaluate(() => performance.timeOrigin)).toBe(timeOrigin);
  expect(sent).toEqual([original, [original[1]]]);
  await expect(article.locator('p')).toHaveText(original);
  await extension.shortcut('U');
  await expect(article.getByRole('dialog')).toContainText('Lookup ' + original[0]);
  expect(sent).toEqual([original, [original[1]], [original[0]]]);
});

test('C24/C32 · a site block during backoff discards waiting retries and new paragraphs before unblocking', async ({ extension }) => {
  await enableSiteControls(extension);
  const article = await selectionArticle(extension, story);
  const sites = await extension.context.newPage();
  await article.bringToFront();
  const sent: string[][] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const { paragraphs } = await translationRequest(request);
    sent.push(paragraphs.map(item => item.text));
    return new Response(null, { status: 429, headers: { 'Retry-After': '10' } });
  });
  await extension.shortcut('Y');
  await expect.poll(() => sent).toEqual([original]);
  await article.locator('p').first().selectText();
  await selectionButton(article).click();
  const dialog = article.getByRole('dialog');
  await expect(dialog).toContainText('Waiting to retry');
  await article.locator('main').evaluate(main => main.insertAdjacentHTML('beforeend', '<p>New paragraph.</p>'));
  await blockSite(sites);
  await expect(dialog).toHaveCount(0);
  await unblockSite(sites);
  await article.bringToFront();
  await article.waitForTimeout(10200);
  await expect(article.locator('p')).toHaveText([...original, 'New paragraph.']);
  expect(sent).toEqual([original]);
  await expect(selectionButton(article)).toHaveCount(0);
});

test('C32 · leaving the active tab during consent cannot defer the original click until return', async ({ extension }) => {
  const settings = await openSettings(extension);
  await saveModel(settings);
  const article = extension.context.pages()[0]!;
  await article.route('https://reader.test/**', route => route.fulfill({ contentType: 'text/html', body: story }));
  await article.goto('https://reader.test/manual');
  const sent: string[][] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    sent.push(paragraphs.map(item => item.text));
    return paragraphs.map(({ id, text }) => ({ id, text: 'Translated ' + text }));
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await settings.bringToFront();
  await extension.answerPermission(true);
  if (!panel.isClosed()) {
    await expect(panel.getByRole('alert')).toContainText(/page/i);
    await panel.close();
  }
  const returned = await extension.openPopup(article);
  const start = returned.getByRole('button', { name: 'Translate this page' });
  await expect(start).toBeEnabled();
  await expect(returned.getByRole('button', { name: 'Allow access to model.test' })).toHaveCount(0);
  expect(sent).toEqual([]);
  await start.click();
  await expect(article.locator('p')).toHaveText(original.map(text => text + 'Translated ' + text));
  expect(sent).toEqual([original]);
});

async function whilePreparingSelection(extension: Extension, article: Page, change: () => Promise<void>) {
  // Hold the synthetic page's main thread once the user sees "Translating".
  // The real browser's final access probe must wait for this document.
  const held = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await article.route('https://reader.test/busy', async route => {
    held.resolve();
    await release.promise;
    await route.fulfill({ body: 'ready' });
  });
  await article.bringToFront();
  await article.locator('p').first().selectText();
  await selectionButton(article).evaluate(button => {
    const root = button.getRootNode();
    const observer = new MutationObserver(() => {
      if (!root.textContent?.includes('Translating')) return;
      observer.disconnect();
      const xhr = new XMLHttpRequest();
      xhr.open('GET', '/busy', false);
      xhr.send();
    });
    observer.observe(root, { subtree: true, childList: true });
  });
  await extension.shortcut('U');
  try {
    await held.promise;
    await change();
  } finally {
    release.resolve();
  }
}

test('C14/C32 · rotating the key before dispatch drops an already prepared selection', async ({ extension }) => {
  const article = await selectionArticle(extension, story);
  const settings = await openSettings(extension, article);
  const replacement = 'synthetic-new-key';
  await settings.getByLabel('API key', { exact: true }).fill(replacement);
  const sent: unknown[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const input = await selectionRequest(request);
    sent.push({ key: request.headers.get('authorization'), text: input.text });
    return selectionResult(input, 'Translated phrase.');
  });
  await whilePreparingSelection(extension, article, async () => {
    await settings.getByRole('button', { name: 'Save model' }).click();
    await expect(settings.getByText('Model saved', { exact: true })).toBeVisible();
  });
  await expect(article.getByRole('dialog')).not.toContainText('Translating');
  expect(sent).toEqual([]);
  await expect(article.getByRole('alert')).toContainText(/changed/i);
  await expect(article.locator('p')).toHaveText(original);
  expect(sent).toEqual([]);
  await extension.shortcut('U');
  await expect(article.getByRole('dialog')).toContainText('Translated phrase.');
  expect(sent).toEqual([{ key: 'Bearer ' + replacement, text: original[0] }]);
});

test('C32 · a revoked service can be granted separately without restarting a stopped group', async ({ extension }) => {
  const article = await selectionArticle(extension, story);
  const sent: string[][] = [];
  const release = Promise.withResolvers<void>();
  let pending: AbortSignal | undefined;
  mockTranslations(extension, async ({ paragraphs }, request) => {
    sent.push(paragraphs.map(item => item.text));
    if (!pending) {
      pending = request.signal;
      await release.promise;
    }
    return paragraphs.map(({ id, text }) => ({ id, text: 'Translated ' + text }));
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  try {
    await expect.poll(() => sent).toEqual([original]);
    expect(await panel.evaluate(() => chrome.permissions.remove({ origins: ['https://model.test/*'] }))).toBe(true);
    await expect.poll(() => pending?.aborted).toBe(true);
    await expect(panel.getByRole('heading', { name: 'Stopped' })).toBeVisible();
    await expect(panel.getByRole('alert')).toContainText('model.test');
    await panel.getByRole('button', { name: 'Allow access to model.test' }).click();
    await expect(panel.getByRole('button', { name: 'Allow access to model.test' })).toHaveCount(0);
    await expect(panel.getByRole('alert')).toContainText(/model.test.*restore.*start/i);
  } finally {
    release.resolve();
  }
  await expect(panel.getByRole('heading', { name: 'Stopped' })).toBeVisible();
  await article.locator('main').evaluate(main => main.insertAdjacentHTML('beforeend', '<p>Fresh.</p>'));
  await article.waitForTimeout(1250);
  await expect(article.locator('p')).toHaveText([...original, 'Fresh.']);
  expect(sent).toEqual([original]);
  await panel.getByRole('button', { name: 'Restore original' }).click();
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await expect(article.locator('p')).toHaveText([...original, 'Fresh.'].map(text => text + 'Translated ' + text));
  expect(sent).toEqual([original, [...original, 'Fresh.']]);
});

test('C32 · blocking the current article during model consent rejects the invocation before a task can start', async ({ extension }) => {
  await enableSiteControls(extension);
  const settings = await openSettings(extension);
  await saveModel(settings);
  await settings.goto('chrome://extensions/sitePermissions');
  const add = settings.getByRole('button', { name: /^(添加|Add)$/ });
  await add.first().click();
  await settings.getByRole('textbox').fill('https://reader.test');
  const article = extension.context.pages()[0]!;
  await article.route('https://reader.test/**', route => route.fulfill({ contentType: 'text/html', body: story }));
  await article.goto('https://reader.test/manual');
  const panel = await extension.openPopup(article);
  const sent: string[][] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    sent.push(paragraphs.map(item => item.text));
    return [];
  });
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await add.last().click();
  await expect(settings.getByText('https://reader.test')).toBeVisible();
  await extension.answerPermission(true);
  await expect(panel.getByRole('alert')).toContainText('Cannot access this page');
  await expect(panel.getByRole('button', { name: 'Translate this page' })).toBeDisabled();
  await expect(article.locator('p')).toHaveText(original);
  expect(sent).toEqual([]);
});

test('C32 · refusing the original host after switching the default identifies the denied recipient', async ({ extension }) => {
  const settings = await openSettings(extension);
  await saveModel(settings);
  await settings.getByRole('button', { name: 'Add model' }).click();
  await saveModel(settings, notes);
  const article = extension.context.pages()[0]!;
  await article.route('https://reader.test/**', route => route.fulfill({ contentType: 'text/html', body: story }));
  await article.goto('https://reader.test/manual');
  const sent: unknown[] = [];
  for (const model of [customModel, notes]) {
    extension.mockModel(model.baseUrl, async request => {
      const { paragraphs } = await translationRequest(request);
      sent.push({ key: request.headers.get('authorization'), url: request.url, text: paragraphs.map(item => item.text) });
      return translated(paragraphs.map(({ id, text }) => ({ id, text: 'Translated ' + text })));
    });
  }
  const panel = await extension.openPopup(article);
  const start = panel.getByRole('button', { name: 'Translate this page' });
  await start.click();
  await settings.getByRole('button', { name: 'Set Notes as default' }).click();
  await expect(panel.getByText(notes.baseUrl)).toBeVisible();
  await extension.answerPermission(false);
  await expect(panel.getByRole('alert')).toContainText('model.test');
  const grant = panel.getByRole('button', { name: 'Allow access to notes.test' });
  await grant.click();
  await extension.answerPermission(true);
  await expect(grant).toHaveCount(0);
  expect(sent).toEqual([]);
  await start.click();
  await expect(article.locator('p')).toHaveText(original.map(text => text + 'Translated ' + text));
  expect(sent).toEqual([{ key: 'Bearer ' + notes.apiKey, url: notes.baseUrl + '/chat/completions', text: original }]);
});

test('C14/C32 · choosing an independent account before dispatch cancels a prepared shared lookup', async ({ extension }) => {
  const article = await selectionArticle(extension, story);
  const settings = await openSettings(extension, article);
  await settings.getByRole('button', { name: 'Add model' }).click();
  await saveModel(settings, notes);
  await allowModel(extension, settings, notes);
  await settings.getByRole('link', { name: 'Custom prompts' }).click();
  await addPrompt(settings, 'Private', 'Keep technical terms.');
  await settings.getByRole('button', { name: 'Set as default' }).click();
  await expect(settings.getByText('Default', { exact: true })).toBeVisible();
  await settings.getByRole('link', { name: 'Advanced' }).click();
  const sent: unknown[] = [];
  for (const model of [customModel, notes]) {
    extension.mockModel(model.baseUrl, async request => {
      const input = await selectionRequest(request);
      sent.push({ key: request.headers.get('authorization'), url: request.url, input });
      return selectionResult(input, 'Selected phrase.');
    });
  }
  await whilePreparingSelection(extension, article, async () => {
    await settings.getByRole('combobox', { name: 'Selection model' }).selectOption({ label: notes.name });
    await expect(settings.getByRole('region', { name: 'Selection translation' })).toContainText(notes.baseUrl);
  });
  await expect(article.getByRole('dialog')).not.toContainText('Translating');
  expect(sent).toEqual([]);
  await expect(article.getByRole('alert')).toContainText(/changed/i);
  await extension.shortcut('U');
  await expect(article.getByRole('dialog')).toContainText('Selected phrase.');
  expect(sent).toEqual([{
    key: 'Bearer ' + notes.apiKey, url: notes.baseUrl + '/chat/completions',
    input: { id: expect.any(String), mode: 'translation', text: original[0], target: 'Simplified Chinese' },
  }]);
});

test('C14/C32 · a cooldown received while the article is busy also holds its prepared selection', async ({ extension }) => {
  const article = await selectionArticle(extension, story);
  const settings = await openSettings(extension, article);
  const sent: string[] = [];
  const times: number[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const { messages } = await request.clone().json();
    times.push(Date.now());
    if (messages[1].content === 'Good morning.') {
      sent.push(messages[1].content);
      return new Response(null, { status: 429, headers: { 'Retry-After': '2' } });
    }
    const input = await selectionRequest(request);
    sent.push(input.text);
    return selectionResult(input, 'After the cooldown.');
  });
  await whilePreparingSelection(extension, article, async () => {
    await settings.getByRole('button', { name: 'Test translation' }).click();
    await expect(settings.getByRole('alert')).toContainText('Rate limit');
  });
  await expect(article.getByRole('dialog')).toContainText('Waiting to retry');
  expect(sent).toEqual(['Good morning.']);
  await expect(article.getByRole('dialog')).toContainText('After the cooldown.');
  expect(sent).toEqual(['Good morning.', original[0]]);
  expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(2000);
});

test('C32 · a redirect cannot forward a group and revoking the service stops its backoff', async ({ extension }) => {
  const article = await selectionArticle(extension, story);
  const sent: unknown[] = [];
  const redirected: string[] = [];
  const release = Promise.withResolvers<void>();
  extension.mockModel(customModel.baseUrl, async request => {
    const { paragraphs } = await translationRequest(request);
    sent.push({ key: request.headers.get('authorization'), url: request.url, text: paragraphs.map(item => item.text) });
    await release.promise;
    return Response.redirect(notes.baseUrl + '/other', 307);
  });
  extension.mockModel(notes.baseUrl, request => {
    redirected.push(request.url);
    return new Response(null, { status: 502 });
  });
  const panel = await extension.openPopup(article);
  const clock = await extension.context.newCDPSession(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  const expected = [{ key: 'Bearer ' + customModel.apiKey, url: customModel.baseUrl + '/chat/completions', text: original }];
  try {
    await expect.poll(() => sent).toEqual(expected);
    await clock.send('Emulation.setVirtualTimePolicy', { policy: 'pause' });
  } finally {
    release.resolve();
  }
  await expect(panel.getByText('Waiting to retry')).toBeVisible();
  expect(redirected).toEqual([]);
  expect(await panel.evaluate(() => chrome.permissions.remove({ origins: ['https://model.test/*'] }))).toBe(true);
  await expect(panel.getByRole('heading', { name: 'Stopped' })).toBeVisible();
  await panel.getByRole('button', { name: 'Allow access to model.test' }).click();
  await expect(panel.getByRole('button', { name: 'Allow access to model.test' })).toHaveCount(0);
  const elapsed = new Promise<void>(resolve => clock.once('Emulation.virtualTimeBudgetExpired', () => resolve()));
  await clock.send('Emulation.setVirtualTimePolicy', { policy: 'advance', budget: 5000 });
  await elapsed;
  expect(sent).toEqual(expected);
  expect(redirected).toEqual([]);
  await expect(article.locator('p')).toHaveText(original);
});
