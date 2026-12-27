import { cacheEntries, delayCache } from './cache';
import { expect, test, type Extension } from './extension';
import { customModel, notes, openSettings, saveModel } from './models';
import { serial, translated } from './reading';
import { allowModel, readingRequest, selectionArticle, selectionButton, selectionRequest, selectionResult } from './selection';
import { delayPermission, worker } from './worker';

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

test('D18/D42 · a cache hit must still fit the current context groups before replay', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>First.</p><p>Second.</p>', serial.model);
  const sent: string[][] = [];
  serial.mockTranslations(extension, ({ paragraphs }) => {
    sent.push(paragraphs.map(item => item.text));
    return paragraphs.map(({ id, text }) => ({ id, text: (paragraphs.length === 1 ? 'Single ' : 'Together ') + text }));
  });
  const panel = await extension.openPopup(article);
  const start = panel.getByRole('button', { name: 'Translate this page' });
  await start.click();
  await expect(article.locator('p')).toHaveText(['First.Together First.', 'Second.Together Second.']);
  await expect.poll(() => cacheEntries(panel)).toHaveLength(2);
  await panel.getByRole('button', { name: 'Restore original' }).click();
  const gate = await delayCache(extension);
  try {
    await start.click();
    await expect.poll(() => gate.evaluate(state => state.held)).toBe(true);
    await panel.evaluate(() => chrome.storage.local.set({ batchParagraphs: 1 }));
  } finally {
    await gate.evaluate(state => state.release());
  }
  await expect(article.locator('p')).toHaveText(['First.Single First.', 'Second.Single Second.']);
  expect(sent).toEqual([['First.', 'Second.'], ['First.'], ['Second.']]);
});

test('D42 · a cache miss for a superseded selection does not reserve a free slot’s tokens', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Keep this phrase.</p>');
  const sent: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const input = await selectionRequest(request);
    sent.push(input.target);
    return selectionResult(input, 'Phrase in ' + input.target);
  });
  const reservations = await worker(extension).evaluateHandle(() => {
    const ids = new Set<string>();
    chrome.storage.session.onChanged.addListener(({ usageReservations }) => {
      for (const entry of usageReservations?.newValue as { id: string }[] ?? []) ids.add(entry.id);
    });
    return ids;
  });
  const gate = await delayCache(extension);
  await article.locator('p').selectText();
  await selectionButton(article).click();
  try {
    await expect.poll(() => gate.evaluate(state => state.held)).toBe(true);
    await worker(extension).evaluate(() => chrome.storage.local.set({ target: 'Japanese' }));
  } finally {
    await gate.evaluate(state => state.release());
  }
  const dialog = article.getByRole('dialog');
  await expect(dialog).toContainText('Settings changed');
  expect(sent).toEqual([]);
  expect(await reservations.evaluate(ids => ids.size)).toBe(0);
  await extension.shortcut('U');
  await expect(dialog).toContainText('Phrase in Japanese');
  expect(sent).toEqual(['Japanese']);
  expect(await reservations.evaluate(ids => ids.size)).toBe(1);
});

test('D09/D42 · changing the target during the last permission check rejects a cached word meaning', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Pick a <em>port</em>.</p>');
  const settings = await openSettings(extension, article);
  const sent: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const input = await selectionRequest(request);
    sent.push(input.target);
    return selectionResult(input, 'Word in ' + input.target);
  });
  await article.bringToFront();
  await article.locator('em').selectText();
  await selectionButton(article).click();
  const dialog = article.getByRole('dialog');
  await expect(dialog).toContainText('Word in Simplified Chinese');
  await expect.poll(() => cacheEntries(settings)).toHaveLength(1);
  const before = await cacheEntries(settings);
  await article.keyboard.press('Escape');
  const cache = await delayCache(extension);
  try {
    await extension.shortcut('U');
    await expect.poll(() => cache.evaluate(state => state.held)).toBe(true);
    await worker(extension).evaluate(() => {
      const contains = chrome.permissions.contains.bind(chrome.permissions);
      chrome.permissions.contains = (async (permissions: chrome.permissions.Permissions) => {
        chrome.permissions.contains = contains;
        const allowed = await contains(permissions);
        await chrome.storage.local.set({ target: 'Japanese' });
        return allowed;
      }) as typeof chrome.permissions.contains;
    });
  } finally {
    await cache.evaluate(state => state.release());
  }
  await expect(dialog).toContainText('Settings changed');
  expect(await cacheEntries(settings)).toEqual(before);
  expect(sent).toEqual(['Simplified Chinese']);
  await extension.shortcut('U');
  await expect(dialog).toContainText('Word in Japanese');
  expect(sent).toEqual(['Simplified Chinese', 'Japanese']);
});

for (const change of ['host access', 'article', 'visibility', 'glossary'] as const) {
  test(`D42 · a change to ${change} during a page cache read prevents replay and LRU refresh`, async ({ extension }) => {
    const article = await selectionArticle(extension, '<p>Local copy.</p>', serial.model);
    const sent: string[][] = [];
    serial.mockTranslations(extension, ({ paragraphs }) => {
      sent.push(paragraphs.map(item => item.text));
      return paragraphs.map(({ id }) => ({ id, text: 'Cached.' }));
    });
    const panel = await extension.openPopup(article);
    const start = panel.getByRole('button', { name: 'Translate this page' });
    await start.click();
    await expect(article.locator('p')).toHaveText('Local copy.Cached.');
    await expect.poll(() => cacheEntries(panel)).toHaveLength(1);
    const saved = await cacheEntries(panel);
    await panel.getByRole('button', { name: 'Restore original' }).click();
    const gate = await delayCache(extension);
    try {
      await start.click();
      await expect.poll(() => gate.evaluate(state => state.held)).toBe(true);
      if (change === 'article') {
        await article.evaluate(() => history.pushState(null, '', '/next'));
        await expect(start).toBeEnabled();
      } else if (change === 'visibility') {
        await article.locator('p').evaluate(p => { p.setAttribute('hidden', ''); });
        await expect(panel.getByText('1 skipped')).toBeVisible();
      } else {
        if (change === 'host access') {
          const origins = [new URL(serial.model.baseUrl).origin + '/*'];
          expect(await panel.evaluate(origins => chrome.permissions.remove({ origins }), origins)).toBe(true);
          expect(await panel.evaluate(origins => chrome.permissions.request({ origins }), origins)).toBe(true);
        } else {
          await panel.evaluate(() => chrome.storage.local.set({
            glossaryRevisions: [{ target: 'Simplified Chinese', version: 1 }],
          }));
        }
        await expect(panel.getByRole('heading', { name: 'Stopped' })).toBeVisible();
      }
    } finally {
      await gate.evaluate(state => state.release());
    }
    const today = panel.getByRole('region', { name: 'Today', exact: true });
    await expect(today).toContainText('Model requests 1');
    await expect(today).toContainText('Cache hits 0');
    await expect(article.locator('p')).toHaveText('Local copy.');
    expect(await cacheEntries(panel)).toEqual(saved);
    expect(sent).toEqual([['Local copy.']]);
    if (change === 'host access') {
      await panel.getByRole('button', { name: 'Restore original' }).click();
      await start.click();
      await expect(article.locator('p')).toHaveText('Local copy.Cached.');
      await expect(today).toContainText('Cache hits 1');
      expect(sent).toEqual([['Local copy.']]);
    }
  });
}

test('D42 · reselecting before final confirmation returns the reservation and requires a new click', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Old choice.</p><p>New choice.</p>', serial.model);
  const sent: string[] = [];
  extension.mockModel(serial.model.baseUrl, async request => {
    const input = await selectionRequest(request);
    sent.push(input.text);
    return selectionResult(input, 'Translated.');
  });
  const allow = await delayPermission(extension);
  const reserved = () => worker(extension).evaluate(async () =>
    (await chrome.storage.session.get<{ usageReservations?: unknown[] }>('usageReservations')).usageReservations?.length ?? 0);
  try {
    await article.locator('p').first().selectText();
    await selectionButton(article).click();
    await expect.poll(reserved).toBe(1);
    await article.locator('p').last().selectText();
    await expect(article.getByRole('dialog')).toHaveCount(0);
    await expect.poll(reserved).toBe(0);
  } finally {
    await allow();
  }
  expect(sent).toEqual([]);
  await selectionButton(article).click();
  await expect(article.getByRole('dialog')).toContainText('Translated.');
  expect(sent).toEqual(['New choice.']);
});

function delayPageAccess(extension: Extension) {
  return worker(extension).evaluateHandle(() => {
    const execute = chrome.scripting.executeScript.bind(chrome.scripting);
    const release = Promise.withResolvers<void>();
    const state = { held: false, release: release.resolve };
    chrome.scripting.executeScript = (async (injection: Parameters<typeof chrome.scripting.executeScript>[0]) => {
      const result = await execute(injection);
      const { usageReservations } = await chrome.storage.session.get<{ usageReservations?: unknown[] }>('usageReservations');
      if (usageReservations?.length && !state.held) {
        chrome.scripting.executeScript = execute;
        state.held = true;
        await release.promise;
      }
      return result;
    }) as typeof chrome.scripting.executeScript;
    return state;
  });
}

test('D31/D42 · cancelling during the last page access probe releases the slot and reservation immediately', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Local draft.</p>', serial.model);
  const sent: string[][] = [];
  serial.mockTranslations(extension, ({ paragraphs }) => {
    sent.push(paragraphs.map(item => item.text));
    return paragraphs.map(({ id }) => ({ id, text: 'Explicit result.' }));
  });
  const panel = await extension.openPopup(article);
  const page = panel.getByRole('region', { name: 'This page', exact: true });
  const gate = await delayPageAccess(extension);
  const start = panel.getByRole('button', { name: 'Translate this page' });
  try {
    await start.click();
    await expect.poll(() => gate.evaluate(state => state.held)).toBe(true);
    await expect(page).toContainText(/Reserved [1-9]/);
    await panel.getByRole('button', { name: 'Cancel' }).click();
    await expect(page).toContainText('Reserved 0');
    await expect(page).toContainText('Model requests 0');
    expect(sent).toEqual([]);
    await panel.getByRole('button', { name: 'Restore original' }).click();
    await start.click();
    await expect(article.locator('p')).toHaveText('Local draft.Explicit result.');
  } finally {
    await gate.evaluate(state => state.release());
  }
  await expect(page).toContainText('Model requests 1');
  expect(sent).toEqual([['Local draft.']]);
});

test('D42 · a missing service grant takes precedence over quota admission', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Not authorized.</p>');
  const panel = await extension.openPopup(article);
  const origins = [new URL(customModel.baseUrl).origin + '/*'];
  expect(await panel.evaluate(origins => chrome.permissions.remove({ origins }), origins)).toBe(true);
  await panel.evaluate(() => chrome.storage.local.set({ pageTokenLimit: 1 }));
  await panel.close();
  const sent: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const input = await selectionRequest(request);
    sent.push(input.text);
    return selectionResult(input, 'Blocked.');
  });
  await article.locator('p').selectText();
  await selectionButton(article).click();
  await expect(article.getByRole('alert')).toContainText('Allow access to model.test');
  expect(sent).toEqual([]);
});

test('D19/D42 · choose the latest batch after a slow document permission check', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>One.</p><p>Two.</p>', serial.model);
  const sent: string[][] = [];
  serial.mockTranslations(extension, ({ paragraphs }) => {
    sent.push(paragraphs.map(item => item.text));
    return paragraphs.map(({ id, text }) => ({ id, text: '译' + text }));
  });
  const panel = await extension.openPopup(article);
  const gate = await delayPageAccess(extension);
  try {
    await panel.getByRole('button', { name: 'Translate this page' }).click();
    await expect.poll(() => gate.evaluate(state => state.held)).toBe(true);
    await panel.evaluate(() => chrome.storage.local.set({ batchParagraphs: 1 }));
  } finally {
    await gate.evaluate(state => state.release());
  }
  await expect(article.locator('p')).toHaveText(['One.译One.', 'Two.译Two.']);
  expect(sent).toEqual([['One.'], ['Two.']]);
});
