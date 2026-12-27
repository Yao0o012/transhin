import { expect, test, type Extension } from './extension';
import { stopWorker, worker } from './worker';
import { customModel, notes, openSettings, saveModel } from './models';
import { openArticle, singleParagraph, translationRequest } from './reading';
import { selectionArticle, selectionButton, selectionRequest } from './selection';

test('D31 · disconnect, 25-second timeout and success each count at dispatch and settle only their own tokens', async ({ extension }) => {
  test.setTimeout(50_000);
  const source = 'Read this sentence after a disconnect.';
  const article = await openArticle(extension, `<p>${source}</p>`);
  const settings = await openSettings(extension, article);
  await settings.getByRole('link', { name: 'Usage and performance' }).click();
  const disconnect = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  const calls: { id: string; text: string; time: number; reserved: number }[] = [];
  let timedOut = 0;
  extension.mockModel(customModel.baseUrl, async request => {
    const { id, text } = singleParagraph((await translationRequest(request)).paragraphs);
    const bytes = Buffer.byteLength(JSON.stringify((await request.json()).messages));
    calls.push({ id, text, time: Date.now(), reserved: 2 * Math.ceil(bytes / 3) });
    if (calls.length === 1) {
      await disconnect.promise;
      return Response.error();
    }
    if (calls.length === 2) {
      // HTTP 408 can cause an invisible replay within a single Chromium fetch.
      await new Promise<void>(resolve => request.signal.addEventListener('abort', () => resolve(), { once: true }));
      timedOut = Date.now();
      return Response.error();
    }
    await finish.promise;
    return Response.json({
      usage: { prompt_tokens: 40, completion_tokens: 10 },
      choices: [{ message: { content: JSON.stringify({ translations: [{ id, text: '重试成功。' }] }) } }],
    });
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  const views = [
    panel.getByRole('region', { name: 'This page' }),
    panel.getByRole('region', { name: 'Today' }),
    settings.getByRole('region', { name: 'Today' }),
  ];
  let projected = 0;
  for (const index of [0, 1, 2]) {
    await expect.poll(() => calls.length, { timeout: index === 2 ? 32_000 : 5000 }).toBe(index + 1);
    const { reserved } = calls[index]!;
    for (const scope of views) {
      await expect(scope).toContainText('Reserved ' + reserved);
      await expect(scope).toContainText('Model requests ' + (index + 1));
      await expect(scope).toContainText(new RegExp('(?:page|Today)' + projected + ' tokens'));
    }
    await expect(article.locator('p')).toHaveText(source);
    if (index < 2) projected += reserved;
    if (!index) disconnect.resolve();
  }
  expect(timedOut - calls[1]!.time).toBeGreaterThan(24_000);
  expect(calls[2]!.time - calls[1]!.time).toBeGreaterThan(25_000);
  expect(calls.map(call => call.text)).toEqual([source, source, source]);
  expect(new Set(calls.map(call => call.id)).size).toBe(3);
  finish.resolve();
  await expect(panel.getByText('1 completed')).toBeVisible();
  await expect(article.locator('p')).toHaveText(source + '重试成功。');
  for (const scope of views) {
    await expect(scope).toContainText('Reserved 0');
    await expect(scope).toContainText('Model requests 3');
    await expect(scope).toContainText((projected + 50) + ' tokens');
    await expect(scope).toContainText(`Input ${projected / 2 + 40} (${projected / 2} estimated)`);
    await expect(scope).toContainText(`Output ${projected / 2 + 10} (${projected / 2} estimated)`);
  }
  await expect(panel.getByText(/may be high/i)).toBeVisible();
  expect(calls).toHaveLength(3);
});

async function bufferReport(extension: Extension) {
  // Hold only the first decoded HTTP body in this worker. Aborting a fetch
  // before the browser buffers it would discard the late report entirely.
  return worker(extension).evaluateHandle(() => {
    const json = Response.prototype.json;
    const buffered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    Response.prototype.json = async function () {
      const data = await json.call(this);
      if (this.url.includes('model.test/')) {
        Response.prototype.json = json;
        buffered.resolve();
        await release.promise;
      }
      return data;
    };
    return { buffered: buffered.promise, release: release.resolve };
  });
}

for (const fault of ['local', 'session', 'session staging'] as const) {
  test(`D31/D39 · a buffered correction survives a ${fault} outage and worker restart`, async ({ extension }) => {
    const article = await selectionArticle(extension, '<p>Chapter one.</p>');
    const gate = await bufferReport(extension);
    let calls = 0;
    extension.mockModel(customModel.baseUrl, async () => {
      calls++;
      return Response.json({ usage: { total_tokens: 50_000 } });
    });
    const panel = await extension.openPopup(article);
    await panel.getByRole('button', { name: 'Translate this page' }).click();
    await gate.evaluate(state => state.buffered);
    await panel.getByRole('button', { name: 'Restore original' }).click();
    const today = panel.getByRole('region', { name: 'Today' });
    await expect(today).toContainText('estimated');
    await expect(today).toContainText('Reserved 0');
    const failure = await worker(extension).evaluateHandle(fault => {
      const failed = Promise.withResolvers<void>();
      const area = chrome.storage[fault === 'local' ? 'local' : 'session'];
      const set = area.set.bind(area);
      area.set = (async (updates: Record<string, unknown>) => {
        const fail = fault === 'local' ? 'usage' in updates
          : fault === 'session staging' ? !!updates.usageCorrection
          : Object.keys(updates).some(name => name.startsWith('usage:'));
        if (fail) {
          failed.resolve();
          throw new Error('Storage unavailable');
        }
        await set(updates);
      }) as typeof set;
      return { observed: failed.promise };
    }, fault);
    await gate.evaluate(state => state.release());
    await failure.evaluate(state => state.observed);
    // Finish the ongoing usage transaction before simulating worker loss.
    // No successful session write can slip in between here and the restart.
    if (fault === 'session staging') {
      const durable = await panel.evaluate(() => navigator.locks.request('usage', () => chrome.storage.local.get('usage')));
      expect(JSON.stringify(durable)).not.toMatch(/Chapter one|reader\.test|usage:|tabId|documentId/);
    }
    await panel.close();
    await stopWorker(extension);
    const reopened = await extension.openPopup(article);
    for (const name of ['Today', 'This page']) {
      const scope = reopened.getByRole('region', { name });
      await expect(scope).toContainText('50000 tokens');
      await expect(scope).toContainText('Reserved 0');
      await expect(scope).toContainText('Model requests 1');
    }
    await reopened.getByRole('button', { name: 'Translate this page' }).click();
    await expect(reopened.getByRole('alert')).toContainText('Page limit');
    expect(calls).toBe(1);
  });
}

test('D31/D42 · a buffered report after navigation cannot settle a different model’s pending request', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>First article.</p>');
  const settings = await openSettings(extension, article);
  await settings.getByRole('button', { name: 'Add model' }).click();
  await saveModel(settings, notes);
  const gate = await bufferReport(extension);
  const finish = Promise.withResolvers<void>();
  const sent: string[] = [];
  let first = 0, next = 0;
  for (const model of [customModel, notes]) {
    extension.mockModel(model.baseUrl, async request => {
      const { id, text } = singleParagraph((await translationRequest(request)).paragraphs);
      const reservation = 2 * Math.ceil(Buffer.byteLength(JSON.stringify((await request.json()).messages)) / 3);
      sent.push(model.name + ' ' + text);
      if (model === notes) {
        next = reservation;
        await finish.promise;
      } else first = reservation;
      return Response.json({
        usage: { total_tokens: model === notes ? 17 : 50 },
        choices: [{ message: { content: JSON.stringify({ translations: [{ id, text: '译 ' + text }] }) } }],
      });
    });
  }
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await gate.evaluate(state => state.buffered);
  await panel.getByRole('button', { name: 'Restore original' }).click();
  const previous = panel.getByRole('region', { name: 'Today' });
  await expect(previous).toContainText(first + ' tokens');
  await expect(previous).toContainText('Reserved 0');
  await panel.close();
  await article.evaluate(() => {
    history.pushState({}, '', '/chapter');
    document.querySelector('p')!.textContent = 'Next article.';
  });
  const current = await extension.openPopup(article);
  const today = current.getByRole('region', { name: 'Today' });
  const page = current.getByRole('region', { name: 'This page' });
  await expect(page).toContainText(/^This page0 tokens/);
  await current.getByRole('combobox', { name: 'Model', exact: true }).selectOption({ label: notes.name });
  await expect(current.getByText(notes.baseUrl, { exact: true })).toBeVisible();
  await current.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect.poll(() => sent).toEqual(['Reading First article.', 'Notes Next article.']);
  await gate.evaluate(state => state.release());
  await expect(today).toContainText(/^Today50 tokens/);
  await expect(today).toContainText('Unsplit 50');
  await expect(today).toContainText('Model requests 2');
  await expect(today).toContainText('Reserved ' + next);
  await expect(page).toContainText(/^This page0 tokens/);
  await expect(page).toContainText('Model requests 1');
  await expect(page).toContainText('Reserved ' + next);
  await expect(current.getByText(/may be high/i)).toHaveCount(0);
  finish.resolve();
  await expect(article.locator('p')).toHaveText('Next article.译 Next article.');
  await expect(page).toContainText(/^This page17 tokens/);
  await expect(today).toContainText(/^Today67 tokens/);
  await expect(today).toContainText('Model requests 2');
  await expect(today).toContainText('Reserved 0');
});

for (const action of ['Cancel', 'Restore original', 'change article', 'close tab', 'dismiss selection'] as const) {
  test(`D10/D31/D42 · ${action} after dispatch keeps the charge without accepting a late translation`, async ({ extension }) => {
    const source = 'Solar wind';
    const article = await selectionArticle(extension, `<p>${source}</p>`);
    const settings = await openSettings(extension, article);
    await settings.getByRole('link', { name: 'Usage and performance' }).click();
    const today = settings.getByRole('region', { name: 'Today' });
    const sent: string[] = [];
    const disconnected = Promise.withResolvers<void>();
    let input = 0;
    extension.mockModel(customModel.baseUrl, async request => {
      const { messages } = await request.clone().json();
      input = Math.ceil(Buffer.byteLength(JSON.stringify(messages)) / 3);
      const item = action === 'dismiss selection' ? await selectionRequest(request)
        : singleParagraph((await translationRequest(request)).paragraphs);
      sent.push(item.text);
      await new Promise<void>(resolve => request.signal.addEventListener('abort', () => resolve(), { once: true }));
      disconnected.resolve();
      const result = { ...item, text: '迟到的译文' };
      const content = JSON.stringify('mode' in item ? result : { translations: [result] });
      return Response.json({ usage: { total_tokens: 17 }, choices: [{ message: { content } }] });
    });
    await article.bringToFront();
    const panel = action === 'dismiss selection' ? undefined : await extension.openPopup(article);
    if (panel) {
      await panel.getByRole('button', { name: 'Translate this page' }).click();
    } else {
      await article.locator('p').selectText();
      await selectionButton(article).click();
      await expect(article.getByRole('dialog')).toBeVisible();
    }
    await expect.poll(() => sent).toEqual([source]);
    await expect(today).toContainText('Reserved ' + 2 * input);
    await expect(today).toContainText('Model requests 1');
    await expect(today).toContainText(/^Today0 tokens/);
    if (action === 'dismiss selection') await article.keyboard.press('Escape');
    else if (action === 'close tab') {
      await panel!.close();
      await article.close();
    } else if (action === 'change article') {
      await panel!.close();
      await article.evaluate(() => {
        history.pushState({}, '', '/new');
        document.querySelector('p')!.textContent = 'New chapter.';
      });
    } else {
      await panel!.getByRole('button', { name: action }).click();
      await panel!.close();
    }
    await disconnected.promise;
    await expect(today).toContainText('Reserved 0');
    await expect(today).toContainText('Model requests 1');
    await expect(today).toContainText('Successful selections 0');
    await expect(today).toContainText(`Input ${input} (${input} estimated)`);
    await expect(today).toContainText(`Output ${input} (${input} estimated)`);
    if (action !== 'close tab') {
      await expect(article.getByRole('dialog')).toHaveCount(0);
      await expect(article.locator('p')).toHaveText(action === 'change article' ? 'New chapter.' : source);
      const reader = await extension.openPopup(article);
      const page = reader.getByRole('region', { name: 'This page' });
      await expect(page).toContainText('Reserved 0');
      await expect(page).toContainText((action === 'change article' ? 0 : 2 * input) + ' tokens');
      await expect(page).toContainText('Model requests ' + (action === 'change article' ? 0 : 1));
    }
    const storage = await settings.evaluate(async () => [
      await chrome.storage.local.get('usage'),
      Object.entries(await chrome.storage.session.get()).filter(([key]) => key.startsWith('usage')),
    ]);
    expect(JSON.stringify(storage)).not.toMatch(/reader\.test|Solar wind|迟到的译文|New chapter/);
    expect(sent).toEqual([source]);
  });
}
