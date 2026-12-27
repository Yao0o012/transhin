import { cacheEntries } from './cache';
import { expect, test } from './extension';
import { customModel, notes, openSettings, saveModel } from './models';
import { serial, translated } from './reading';
import { allowModel, readingRequest, selectionArticle, selectionButton, selectionRequest, selectionResult } from './selection';
import { delayPermission } from './worker';

test('D42 · replacing credentials after reservation prevents the original request and releases all tokens', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Keep this draft local.</p>', serial.model);
  const sent: string[][] = [];
  serial.mockTranslations(extension, ({ paragraphs }) => {
    sent.push(paragraphs.map(item => item.text));
    return paragraphs.map(({ id }) => ({ id, text: 'Late result.' }));
  });
  const allow = await delayPermission(extension);
  const panel = await extension.openPopup(article);
  const page = panel.getByRole('region', { name: 'This page', exact: true });
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  try {
    await expect(page).toContainText(/Reserved [1-9]/);
    await panel.evaluate(async () => {
      const { models } = await chrome.storage.local.get<{ models: { profiles: { apiKey: string; revision: number }[] } }>('models');
      const profile = models.profiles[0]!;
      profile.apiKey = 'synthetic-replacement';
      profile.revision++;
      await chrome.storage.local.set({ models });
    });
  } finally {
    await allow();
  }
  await expect(panel.getByRole('heading', { name: 'Stopped' })).toBeVisible();
  await expect(page).toContainText('Reserved 0');
  expect(sent).toEqual([]);
  await expect(page).toContainText('Model requests 0');
  await expect(article.locator('p')).toHaveText('Keep this draft local.');
});

test('D10/D31/D42 · replacing a key aborts old page and word calls but a rename leaves them running', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Read the <em>port</em> number.</p>');
  const pending: Request[] = [];
  const release = Promise.withResolvers<void>();
  extension.mockModel(customModel.baseUrl, async request => {
    pending.push(request);
    const input = await readingRequest(request);
    await release.promise;
    return 'paragraphs' in input
      ? translated(input.paragraphs.map(({ id }) => ({ id, text: 'Old page.' })))
      : selectionResult(input, 'Old word.');
  });
  await extension.shortcut('Y');
  await expect.poll(() => pending.length).toBe(1);
  await article.locator('em').selectText();
  await extension.shortcut('U');
  try {
    await expect.poll(() => pending.length).toBe(2);
    const settings = await openSettings(extension, article);
    await saveModel(settings, { ...customModel, name: 'Renamed' });
    expect(pending.map(request => request.signal.aborted)).toEqual([false, false]);
    await saveModel(settings, { ...customModel, apiKey: 'synthetic-replacement' });
    await expect.poll(() => pending.map(request => request.signal.aborted)).toEqual([true, true]);
    await settings.close();
  } finally {
    release.resolve();
  }
  await expect(article.getByRole('dialog')).toContainText('Settings changed');
  await expect(article.locator('p')).toHaveText('Read the port number.');
  const panel = await extension.openPopup(article);
  await expect(panel.getByRole('alert')).toContainText('model settings changed');
  const page = panel.getByRole('region', { name: 'This page', exact: true });
  await expect(page).toContainText('Model requests 2');
  await expect(page).toContainText('Reserved 0');
  expect(await cacheEntries(panel)).toEqual([]);
  expect(await readingRequest(pending[0]!)).toMatchObject({ paragraphs: [{ text: 'Read the port number.' }] });
  expect(await readingRequest(pending[1]!)).toMatchObject({ mode: 'word', text: 'port', sentence: 'Read the port number.' });
  expect(pending).toHaveLength(2);
});

test('D09/D10/D42 · changing the word lookup account cancels delivery without forwarding the old selection', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Choose a <em>port</em>.</p>');
  const settings = await openSettings(extension, article);
  await settings.getByRole('button', { name: 'Add model' }).click();
  await saveModel(settings, notes);
  await allowModel(extension, settings, notes);
  await settings.getByRole('link', { name: 'Advanced' }).click();
  const pending: Request[] = [];
  const release = Promise.withResolvers<void>();
  for (const model of [customModel, notes]) {
    extension.mockModel(model.baseUrl, async request => {
      pending.push(request);
      const input = await selectionRequest(request);
      if (pending.length === 1) await release.promise;
      return selectionResult(input, model === notes ? 'New meaning.' : 'Old meaning.');
    });
  }
  await article.bringToFront();
  await article.locator('em').selectText();
  await selectionButton(article).click();
  try {
    await expect.poll(() => pending.length).toBe(1);
    await settings.bringToFront();
    await settings.getByRole('combobox', { name: 'Selection model' }).selectOption({ label: notes.name });
    await expect.poll(() => pending[0]!.signal.aborted).toBe(true);
  } finally {
    release.resolve();
  }
  await article.bringToFront();
  await expect(article.getByRole('dialog')).toContainText('Settings changed');
  expect(await cacheEntries(settings)).toEqual([]);
  expect(pending).toHaveLength(1);
  await extension.shortcut('U');
  await expect(article.getByRole('dialog')).toContainText('New meaning.');
  expect(pending.map(request => [request.url, request.headers.get('Authorization')]))
    .toEqual([customModel, notes].map(model => [model.baseUrl + '/chat/completions', 'Bearer ' + model.apiKey]));
  for (const request of pending) {
    expect(await selectionRequest(request)).toMatchObject({ mode: 'word', text: 'port', sentence: 'Choose a port.' });
  }
  await expect.poll(() => cacheEntries(settings)).toHaveLength(1);
  expect(JSON.stringify(await cacheEntries(settings))).not.toContain('Old meaning.');
});
