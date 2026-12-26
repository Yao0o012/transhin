import type { Page } from '@playwright/test';
import { expect, test, type Extension } from './extension';
import { selectionArticle } from './selection';
import { serial, singleParagraph, translationRequest } from './reading';

function worker(extension: Extension) {
  return extension.context.serviceWorkers().find(item => item.url().includes(extension.id))!;
}

async function stopWorker(extension: Extension) {
  const session = await extension.context.newCDPSession(extension.context.pages()[0]!);
  const url = worker(extension).url();
  const stopped = Promise.withResolvers<void>();
  let id = '';
  session.on('ServiceWorker.workerVersionUpdated', ({ versions }) => {
    for (const version of versions) {
      if (version.scriptURL !== url) continue;
      if (version.runningStatus === 'running') id = version.versionId;
      if (id && id === version.versionId && version.runningStatus === 'stopped') stopped.resolve();
    }
  });
  try {
    await session.send('ServiceWorker.enable');
    await expect.poll(() => id).not.toBe('');
    await session.send('ServiceWorker.stopWorker', { versionId: id });
    await stopped.promise;
  } finally {
    await session.detach();
  }
}

function scopes(panel: Page) {
  return ['Today', 'This page'].map(name => panel.getByRole('region', { name, exact: true }));
}

test('D38 · ending the worker during final permission releases an unsent reservation without replay', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Never delivered.</p>', serial.model);
  const sent: string[] = [];
  serial.mockTranslations(extension, ({ paragraphs }) => {
    sent.push(singleParagraph(paragraphs).text);
    return paragraphs;
  });
  await worker(extension).evaluate(() => {
    const contains = chrome.permissions.contains.bind(chrome.permissions);
    chrome.permissions.contains = (async (permissions: chrome.permissions.Permissions) => {
      const allowed = await contains(permissions);
      const { usageReservations } = await chrome.storage.session.get<{ usageReservations?: unknown[] }>('usageReservations');
      if (usageReservations?.length) await new Promise(() => {});
      return allowed;
    }) as typeof chrome.permissions.contains;
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  for (const scope of scopes(panel)) await expect(scope).toContainText(/Reserved [1-9]/);
  const local = await panel.evaluate(() => chrome.storage.local.get('usage'));
  expect(JSON.stringify(local)).toMatch(/"amount":[1-9]/);
  expect(JSON.stringify(local)).not.toMatch(/Never delivered|reader\.test|private-token|usage:|documentId|tabId|localhost/);
  await panel.close();
  await stopWorker(extension);
  const after = await extension.openPopup(article);
  for (const scope of scopes(after)) {
    await expect(scope).toContainText('Reserved 0');
    await expect(scope).toContainText('Model requests 0');
  }
  await expect(after.getByText('1 failed')).toBeVisible();
  expect(sent).toEqual([]);
});

test('D38 · stop during a page request and a queued sample, resume only a new sample and retain both settlements', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Orphaned marker.</p>', serial.model);
  const settings = await extension.context.newPage();
  await settings.goto(`chrome-extension://${extension.id}/options.html`);
  const release = Promise.withResolvers<void>();
  let projected = 0;
  const sent: string[] = [];
  extension.mockModel(serial.model.baseUrl, async request => {
    const { messages } = await request.clone().json();
    if (messages[1].content === 'Good morning.') {
      sent.push('sample');
      return Response.json({ usage: { total_tokens: 11 }, choices: [{ message: { content: '早上好' } }] });
    }
    sent.push(singleParagraph((await translationRequest(request)).paragraphs).text);
    projected = 2 * Math.ceil(Buffer.byteLength(JSON.stringify(messages)) / 3);
    await release.promise;
    return Response.json({ usage: { total_tokens: 100 } });
  });
  const panel = await extension.openPopup(article);
  const sample = settings.getByRole('button', { name: 'Test translation' });
  try {
    await panel.getByRole('button', { name: 'Translate this page' }).click();
    await expect.poll(() => sent).toEqual(['Orphaned marker.']);
    for (const scope of scopes(panel)) await expect(scope).toContainText('Reserved ' + projected);
    await panel.close();
    await sample.click();
    await expect(settings.getByText('Waiting for a translation slot…')).toBeVisible();
    await stopWorker(extension);
    await expect(sample).toBeEnabled();
    const reopened = await extension.openPopup(article);
    for (const scope of scopes(reopened)) {
      await expect(scope).toContainText('Reserved ' + projected);
      await expect(scope).toContainText('Model requests 1');
    }
    await expect(reopened.getByText('1 failed')).toBeVisible();
    await reopened.close();
    await worker(extension).evaluate(() => {
      const now = Date.now;
      Date.now = () => now() + 20_000;
    });
    await sample.click();
    await expect(settings.getByText('Waiting for a translation slot…')).toBeVisible();
    expect(sent).toEqual(['Orphaned marker.']);
    await expect(settings.getByText('早上好')).toBeVisible({ timeout: 8000 });
    await stopWorker(extension);
  } finally {
    release.resolve();
  }
  const after = await extension.openPopup(article);
  const [today, page] = scopes(after);
  await expect(today!).toContainText(`${projected + 11} tokens`);
  await expect(today!).toContainText('Model requests 2');
  await expect(today!).toContainText('Test translations 1');
  await expect(page!).toContainText(`${projected} tokens`);
  await expect(page!).toContainText('Model requests 1');
  for (const scope of scopes(after)) await expect(scope).toContainText('Reserved 0');
  await expect(after.getByText(/Estimates for these requests may be high/)).toBeVisible();
  expect(sent).toEqual(['Orphaned marker.', 'sample']);
});

test('D39 · a full local store pauses before sending and Resume rechecks the current article', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Storage marker.</p>', serial.model);
  const sent: string[] = [];
  serial.mockTranslations(extension, ({ paragraphs }) => {
    const { id, text } = singleParagraph(paragraphs);
    sent.push(text);
    return [{ id, text: '重试成功' }];
  });
  const panel = await extension.openPopup(article);
  const remaining = await panel.evaluate(async () => {
    const area = chrome.storage.local;
    const available = area.QUOTA_BYTES - await area.getBytesInUse(null);
    await area.set({ quotaFixture: 'x'.repeat(available - 32) });
    return area.QUOTA_BYTES - await area.getBytesInUse(null);
  });
  expect(remaining).toBeLessThan(32);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await expect(panel.getByRole('heading', { name: 'Paused' })).toBeVisible();
  await expect(panel.getByRole('alert')).toContainText(/usage storage.*incomplete/i);
  await expect(panel.getByText('1 pending')).toBeVisible();
  expect(sent).toEqual([]);
  await panel.evaluate(() => chrome.storage.local.remove('quotaFixture'));
  await article.locator('p').evaluate(node => { node.textContent = 'Current article.'; });
  await expect(panel.getByText('1 skipped')).toBeVisible();
  expect(sent).toEqual([]);
  await panel.getByRole('button', { name: 'Resume' }).click();
  await expect(panel.getByText('1 completed')).toBeVisible();
  await expect(article.locator('p')).toHaveText('Current article.重试成功');
  for (const scope of scopes(panel)) {
    await expect(scope).toContainText('Reserved 0');
    await expect(scope).toContainText('Model requests 1');
  }
  expect(sent).toEqual(['Current article.']);
});

async function failUsage(extension: Extension, operation: 'get' | 'set') {
  await worker(extension).evaluate(operation => {
    const area = chrome.storage.local;
    const original = area[operation].bind(area);
    Object.assign(area, { [operation]: (key: string | object) => {
      if (key === 'usage' || (key && typeof key === 'object' && 'usage' in key)) {
        return Promise.reject(new Error('Fixture storage failure'));
      }
      return Reflect.apply(original, area, [key]);
    } });
    Object.assign(globalThis, { restoreUsage() { Object.assign(area, { [operation]: original }); } });
  }, operation);
}

for (const operation of ['get', 'set'] as const) {
  test(`D39 · local ${operation} failure after dispatch retains the translation and settles once after recovery`, async ({ extension }) => {
    const article = await selectionArticle(extension, '<p>First attempt.</p>', serial.model);
    const sent: string[] = [];
    const release = Promise.withResolvers<void>();
    extension.mockModel(serial.model.baseUrl, async request => {
      const { text, id } = singleParagraph((await translationRequest(request)).paragraphs);
      sent.push(text);
      await release.promise;
      const content = JSON.stringify({ translations: [{ id, text: '译 ' + text }] });
      return Response.json({ usage: { total_tokens: sent.length === 1 ? 200 : 50 }, choices: [{ message: { content } }] });
    });
    const panel = await extension.openPopup(article);
    try {
      await panel.getByRole('button', { name: 'Translate this page' }).click();
      await expect.poll(() => sent).toEqual(['First attempt.']);
      for (const scope of scopes(panel)) await expect(scope).toContainText('Model requests 1');
      await failUsage(extension, operation);
    } finally {
      release.resolve();
    }
    await expect(article.locator('p')).toHaveText('First attempt.译 First attempt.');
    await expect(panel.getByText(/statistics may be incomplete/i)).toBeVisible();
    await article.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<p>Second attempt.</p>'));
    await expect(panel.getByRole('heading', { name: 'Paused' })).toBeVisible();
    await expect(panel.getByText('1 pending')).toBeVisible();
    expect(sent).toEqual(['First attempt.']);
    await worker(extension).evaluate(() =>
      (globalThis as typeof globalThis & { restoreUsage(): void }).restoreUsage());
    await panel.close();
    await stopWorker(extension);
    const after = await extension.openPopup(article);
    for (const scope of scopes(after)) {
      await expect(scope).toContainText('200 tokens');
      await expect(scope).toContainText('Reserved 0');
      await expect(scope).toContainText('Model requests 1');
    }
    expect(sent).toEqual(['First attempt.']);
    await after.getByRole('button', { name: 'Resume' }).click();
    await expect(after.getByText('2 completed')).toBeVisible();
    for (const scope of scopes(after)) {
      await expect(scope).toContainText('250 tokens');
      await expect(scope).toContainText('Model requests 2');
    }
    expect(sent).toEqual(['First attempt.', 'Second attempt.']);
  });
}

test.describe('D35/D38 · full browser restart', () => {
  test.use({ loadAtStartup: true });

  test('an unresolved sample settles at its original deadline in an open view and still limits another attempt', async ({ extension }) => {
    await selectionArticle(extension, '<p>Another article.</p>', serial.model);
    const settings = await extension.context.newPage();
    const url = `chrome-extension://${extension.id}/options.html`;
    await settings.goto(url);
    const start = await worker(extension).evaluate(() => {
      const noon = new Date().setHours(12, 0, 0, 0);
      Date.now = () => noon;
      return noon;
    });
    await settings.getByRole('link', { name: 'Usage and performance' }).click();
    await settings.getByLabel('Tokens per day').fill('92');
    await settings.getByRole('button', { name: 'Save token limits' }).click();
    await expect(settings.getByText('Token limits saved')).toBeVisible();
    const sent: string[] = [];
    const release = Promise.withResolvers<void>();
    extension.mockModel(serial.model.baseUrl, async request => {
      sent.push((await request.json()).messages[1].content);
      await release.promise;
      return Response.json({ usage: { total_tokens: 100 } });
    });
    await settings.goto(url);
    try {
      await settings.getByRole('button', { name: 'Test translation' }).click();
      await expect.poll(() => sent).toEqual(['Good morning.']);
      await extension.restart();
    } finally {
      release.resolve();
    }
    await worker(extension).evaluate(start => {
      const now = Date.now;
      const firstRead = now();
      Date.now = () => start + 23_000 + (now() - firstRead);
    }, start);
    const reopened = await extension.context.newPage();
    await reopened.goto(url + '#usage');
    const today = reopened.getByRole('region', { name: 'Today', exact: true });
    await expect(today).toContainText('Reserved 92');
    await expect(today).toContainText('Available 0');
    await expect(today).toContainText('92 tokens');
    await expect(today).toContainText('Reserved 0');
    await expect(today).toContainText('Model requests 1');
    await expect(today).toContainText('Test translations 1');
    await reopened.goto(url);
    await reopened.getByRole('button', { name: 'Test translation' }).click();
    await expect(reopened.getByRole('alert')).toContainText('Daily limit');
    expect(sent).toEqual(['Good morning.']);
  });
});

test('D35/D38 · after midnight an interrupted call counts only against the surviving article', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Last chapter.</p>', serial.model);
  const sent: string[] = [];
  let reserved = 0;
  const release = Promise.withResolvers<void>();
  extension.mockModel(serial.model.baseUrl, async request => {
    const { text } = singleParagraph((await translationRequest(request)).paragraphs);
    sent.push(text);
    reserved = 2 * Math.ceil(Buffer.byteLength(JSON.stringify((await request.json()).messages)) / 3);
    await release.promise;
    return Response.json({ usage: { total_tokens: 17 } });
  });
  // The new worker sees the real local day, beyond the old timeout.
  await worker(extension).evaluate(() => { Date.now = () => new Date(2020, 11, 31, 23, 59, 58).getTime(); });
  try {
    const panel = await extension.openPopup(article);
    await panel.getByRole('button', { name: 'Translate this page' }).click();
    await expect.poll(() => sent).toEqual(['Last chapter.']);
    await expect(scopes(panel)[0]!).toContainText('Reserved ' + reserved);
    await panel.close();
    await stopWorker(extension);
  } finally {
    release.resolve();
  }
  const reopened = await extension.openPopup(article);
  const [today, page] = scopes(reopened);
  await expect(today!).toContainText(/^Today0 tokens/);
  await expect(today!).toContainText('Reserved 0');
  await expect(today!).toContainText('Model requests 0');
  await expect(page!).toContainText(`${reserved} tokens`);
  await expect(page!).toContainText('Reserved 0');
  await reopened.close();
  await article.reload();
  const fresh = await extension.openPopup(article);
  for (const scope of scopes(fresh)) {
    await expect(scope).toContainText('Model requests 0');
    await expect(scope).toContainText('Reserved 0');
  }
  expect(sent).toEqual(['Last chapter.']);
});

test('D15/D39 · a failed cache write and a worker restart cannot reset a spent page limit', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Cache failure.</p>', serial.model);
  const sent: string[] = [];
  extension.mockModel(serial.model.baseUrl, async request => {
    const { id, text } = singleParagraph((await translationRequest(request)).paragraphs);
    sent.push(text);
    const content = JSON.stringify({ translations: [{ id, text: '仍可阅读' }] });
    return Response.json({ usage: { total_tokens: 50_000 }, choices: [{ message: { content } }] });
  });
  await worker(extension).evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      if (this.transaction.db.name === 'translation-cache') {
        Object.assign(globalThis, { failedWrite: true });
        this.transaction.abort();
        throw new DOMException('Full', 'QuotaExceededError');
      }
      return put.call(this, value, key);
    };
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await expect(article.locator('p')).toHaveText('Cache failure.仍可阅读');
  await expect.poll(() => worker(extension).evaluate(() => 'failedWrite' in globalThis)).toBe(true);
  await panel.close();
  await stopWorker(extension);
  const after = await extension.openPopup(article);
  for (const scope of scopes(after)) await expect(scope).toContainText('50000 tokens');
  await expect(scopes(after)[1]!).toContainText('Available 0');
  await after.getByRole('button', { name: 'Restore original' }).click();
  await after.getByRole('button', { name: 'Translate this page' }).click();
  await expect(after.getByRole('alert')).toContainText('Page limit');
  await expect(after.getByText('1 pending')).toBeVisible();
  expect(sent).toEqual(['Cache failure.']);
});
