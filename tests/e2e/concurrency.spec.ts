import type { Page } from '@playwright/test';
import { expect, test, type Extension } from './extension';
import { delayPermission, stopWorker, worker } from './worker';
import { customModel, saveModel } from './models';
import { completion, singleParagraph, translated, translationRequest } from './reading';
import { allowModel, selectionButton, selectionRequest, selectionResult } from './selection';

async function newWindow(settings: Page, url = settings.url()) {
  const [page] = await Promise.all([
    settings.context().waitForEvent('page'),
    settings.evaluate(url => chrome.windows.create({ url }), url),
  ]);
  await page.waitForURL(url);
  return page;
}

const testSample = (settings: Page) => settings.getByRole('button', { name: 'Test translation' }).click();

async function heldModel(extension: Extension, model = customModel) {
  const settings = extension.context.pages()[0]!;
  await settings.goto(`chrome-extension://${extension.id}/options.html`);
  await saveModel(settings, model);
  await allowModel(extension, settings, model);
  const calls: { request: Request; finish: (reply: Response) => void }[] = [];
  const closed: number[] = [];
  let peak = 0;
  extension.mockModel(model.baseUrl, request => {
    if (request.method === 'GET') return Response.json({ data: [{ id: 'while-busy' }] });
    return new Promise<Response>(finish => {
      const index = calls.push({ request, finish }) - 1;
      peak = Math.max(peak, calls.length - closed.length);
      request.signal.addEventListener('abort', () => {
        closed.push(index);
        finish(Response.error());
      });
    });
  });
  return { settings, calls, closed, get peak() { return peak; } };
}

test('D20/D21 · three cloud calls share a profile across windows, releasing the second admits a fourth', async ({ extension }) => {
  const model = await heldModel(extension);
  const { calls, settings, closed } = model;
  const windows = [settings];
  for (let i = 0; i < 3; i++) {
    if (i) windows.push(await newWindow(settings));
    await testSample(windows[i]!);
    await expect.poll(() => calls.length).toBe(i + 1);
  }
  const fourth = await newWindow(settings);
  await testSample(fourth);
  await fourth.getByRole('button', { name: 'Load models' }).click();
  await expect(fourth.getByLabel('Available models')).toContainText('while-busy');
  expect(calls).toHaveLength(3);
  calls[1]!.finish(completion('第二次'));
  await expect(windows[1]!.getByText('第二次')).toBeVisible();
  await expect.poll(() => calls.length).toBe(4);
  expect(closed).toEqual([1]);
  expect(model.peak).toBe(3);
  for (const index of [3, 2, 0]) {
    calls[index]!.finish(completion('早安'));
    await expect((windows[index] ?? fourth).getByText('早安')).toBeVisible();
  }
  expect(closed).toEqual([1, 3, 2, 0]);
});

const waiting = (page: Page) => page.getByText('Waiting for a translation slot…');

for (const baseUrl of ['http://LOCALHOST:11434/v1', 'http://127.1:1234/v1', 'https://[0:0:0:0:0:0:0:1]:1234/v1']) {
  test(`D21 · ${baseUrl} has one slot and shows when a second window is waiting`, async ({ extension }) => {
    const model = await heldModel(extension, { ...customModel, baseUrl });
    const { settings, calls } = model;
    await testSample(settings);
    await expect.poll(() => calls.length).toBe(1);
    const second = await newWindow(settings);
    await testSample(second);
    await expect(waiting(second)).toBeVisible();
    expect(calls).toHaveLength(1);
    calls[0]!.finish(completion('早安'));
    await expect.poll(() => calls.length).toBe(2);
    await expect(waiting(second)).toHaveCount(0);
    await expect(second.getByRole('button', { name: 'Translating…' })).toBeDisabled();
    calls[1]!.finish(completion('早上好'));
    await expect(second.getByText('早上好')).toBeVisible();
    expect(model.peak).toBe(1);
  });
}

const local = { ...customModel, baseUrl: 'http://localhost:11434/v1' };

test('D21/D22 · withdrawing a queued sample and closing an in-flight window frees just one slot', async ({ extension }) => {
  const model = await heldModel(extension, local);
  const { settings, calls, closed } = model;
  await testSample(settings);
  await expect.poll(() => calls.length).toBe(1);
  const withdrawn = await newWindow(settings);
  await testSample(withdrawn);
  await expect(waiting(withdrawn)).toBeVisible();
  await withdrawn.getByRole('link', { name: 'Usage and performance' }).click();
  const next = await newWindow(settings);
  await testSample(next);
  await expect(waiting(next)).toBeVisible();
  const last = await newWindow(settings);
  await testSample(last);
  await expect(waiting(last)).toBeVisible();
  await settings.close();
  await expect.poll(() => closed).toEqual([0]);
  await expect.poll(() => calls.length).toBe(2);
  await expect(waiting(last)).toBeVisible();
  calls[1]!.finish(new Response(null, { status: 400 }));
  await expect(next.getByRole('alert')).toContainText('No complete translation');
  await expect.poll(() => calls.length).toBe(3);
  calls[2]!.finish(completion('早安'));
  await expect(last.getByText('早安')).toBeVisible();
  expect(closed).toEqual([0, 1, 2]);
  expect(model.peak).toBe(1);
});

async function startPage(extension: Extension, settings: Page, text: string | string[] = 'A short sentence.') {
  const url = 'https://reader.test/' + crypto.randomUUID();
  const html = typeof text === 'string' ? `<p>${text}</p>`
    : text.map(sentence => `<article><p>${sentence}</p></article>`).join('');
  extension.mockModel(url, () => new Response(html, { headers: { 'Content-Type': 'text/html' } }));
  const article = await newWindow(settings, url);
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await expect(panel.getByText(`${typeof text === 'string' ? 1 : text.length} pending`)).toBeVisible();
  await panel.close();
  return article;
}

test('D21 · a page, a sample and a manual retry use one local slot in turn', async ({ extension }) => {
  const model = await heldModel(extension, local);
  const { settings, calls } = model;
  const article = await startPage(extension, settings);
  await expect.poll(() => calls.length).toBe(1);
  const original = singleParagraph((await translationRequest(calls[0]!.request)).paragraphs);
  await testSample(settings);
  await expect(waiting(settings)).toBeVisible();
  expect(calls).toHaveLength(1);
  calls[0]!.finish(new Response(null, { status: 400 }));
  await expect.poll(() => calls.length).toBe(2);
  expect((await calls[1]!.request.json()).messages[1].content).toBe('Good morning.');
  await article.getByRole('button', { name: 'Retry' }).click();
  await expect(article.getByText('Retrying…')).toBeVisible();
  const panel = await extension.openPopup(article);
  await expect(panel.getByText('1 pending')).toBeVisible();
  expect(calls).toHaveLength(2);
  calls[1]!.finish(completion('早安'));
  await expect.poll(() => calls.length).toBe(3);
  const retry = singleParagraph((await translationRequest(calls[2]!.request)).paragraphs);
  expect(retry.text).toBe(original.text);
  expect(retry.id).not.toBe(original.id);
  calls[2]!.finish(translated([{ id: retry.id, text: '一句短句。' }]));
  await expect(article.locator('p')).toHaveText('A short sentence.一句短句。');
  await expect(panel.getByText('1 completed')).toBeVisible();
  expect(model.peak).toBe(1);
});

test('D21/D22 · closing a waiting selection drops it and a fresh one can follow the page', async ({ extension }) => {
  const model = await heldModel(extension, local);
  const { settings, calls } = model;
  const article = await startPage(extension, settings, 'A <span>short</span> sentence.');
  await expect.poll(() => calls.length).toBe(1);
  await article.locator('p').selectText();
  await selectionButton(article).click();
  await expect(waiting(article)).toBeVisible();
  await article.keyboard.press('Escape');
  await expect(waiting(article)).toHaveCount(0);
  await testSample(settings);
  await expect(waiting(settings)).toBeVisible();
  expect(calls).toHaveLength(1);
  calls[0]!.finish(new Response(null, { status: 400 }));
  await expect.poll(() => calls.length).toBe(2);
  expect((await calls[1]!.request.json()).messages[1].content).toBe('Good morning.');
  await article.locator('span').first().selectText();
  await selectionButton(article).click();
  await expect(waiting(article)).toBeVisible();
  calls[1]!.finish(completion('早安'));
  await expect.poll(() => calls.length).toBe(3);
  await expect(article.getByRole('dialog')).toContainText('Translating…');
  // Waiting leaves both automatic retries available.
  for (const i of [2, 3]) {
    expect((await selectionRequest(calls[i]!.request)).text).toBe('short');
    calls[i]!.finish(new Response(null, { status: 503 }));
    await expect.poll(() => calls.length).toBe(i + 2);
  }
  const lookup = await selectionRequest(calls[4]!.request);
  expect(lookup.mode).toBe('word');
  calls[4]!.finish(selectionResult(lookup, '词义'));
  await expect(article.getByRole('dialog')).toContainText('词义');
  expect(model.peak).toBe(1);
});

test('D21 · renaming keeps a slot, another profile and a new revision are independent', async ({ extension }) => {
  const model = await heldModel(extension, local);
  const { settings, calls } = model;
  await testSample(settings);
  await expect.poll(() => calls.length).toBe(1);
  const editor = await newWindow(settings);
  const renamed = { ...local, name: 'Renamed' };
  await saveModel(editor, renamed);
  const queued = await newWindow(settings);
  await testSample(queued);
  await expect(waiting(queued)).toBeVisible();
  await editor.getByRole('button', { name: 'Add model' }).click();
  await saveModel(editor, { ...local, name: 'Second profile' });
  await testSample(editor);
  await expect.poll(() => calls.length).toBe(2);
  const replacement = await newWindow(settings);
  await saveModel(replacement, { ...renamed, apiKey: 'synthetic-new-key' });
  await testSample(replacement);
  await expect.poll(() => calls.length).toBe(3);
  const last = await newWindow(settings);
  await testSample(last);
  await expect(waiting(last)).toBeVisible();
  calls[0]!.finish(completion('旧密钥'));
  await expect(queued.getByRole('alert')).toContainText('Model settings changed');
  calls[1]!.finish(new Response(null, { status: 401 }));
  await expect(editor.getByRole('alert')).toContainText('Check your API key');
  await expect(waiting(last)).toBeVisible();
  expect(calls).toHaveLength(3);
  calls[2]!.finish(completion('新密钥'));
  await expect.poll(() => calls.length).toBe(4);
  calls[3]!.finish(completion('新密钥再次试译'));
  await expect(last.getByText('新密钥再次试译')).toBeVisible();
  expect(calls.map(({ request }) => request.headers.get('Authorization'))).toEqual([
    'Bearer synthetic-reading-key', 'Bearer synthetic-reading-key', 'Bearer synthetic-new-key', 'Bearer synthetic-new-key',
  ]);
  expect(model.peak).toBe(3);
});

test('D21 · a queued page and selection refuse replacement credentials before sending', async ({ extension }) => {
  const { settings, calls } = await heldModel(extension, local);
  await testSample(settings);
  await expect.poll(() => calls.length).toBe(1);
  const article = await startPage(extension, settings);
  await article.locator('p').selectText();
  await selectionButton(article).click();
  await expect(waiting(article)).toBeVisible();
  const editor = await newWindow(settings);
  await saveModel(editor, { ...local, apiKey: 'synthetic-new-key' });
  calls[0]!.finish(completion('早安'));
  await expect(article.getByRole('dialog')).toContainText('Settings changed');
  const panel = await extension.openPopup(article);
  await expect(panel.getByRole('alert')).toContainText('model settings changed');
  expect(calls).toHaveLength(1);
});

test('D21 · a new service cooldown blocks queued selections, samples and model lists', async ({ extension }) => {
  const { settings, calls } = await heldModel(extension, local);
  const article = await startPage(extension, settings);
  await expect.poll(() => calls.length).toBe(1);
  await article.locator('p').selectText();
  await selectionButton(article).click();
  await expect(waiting(article)).toBeVisible();
  await testSample(settings);
  await expect(waiting(settings)).toBeVisible();
  const prior = extension.requests.slice();
  calls[0]!.finish(new Response(null, { status: 429, headers: { 'Retry-After': '60' } }));
  await expect(article.getByRole('dialog')).toContainText('Waiting to retry');
  await expect(settings.getByRole('alert')).toContainText('Rate limit');
  await settings.getByRole('button', { name: 'Load models' }).click();
  await expect(settings.getByRole('alert')).toHaveCount(2);
  expect(extension.requests).toEqual(prior);
  expect(calls).toHaveLength(1);
});

test('D01 · settings explain the default per-profile limits in both languages without sending', async ({ extension }) => {
  const settings = extension.context.pages()[0]!;
  await settings.goto(`chrome-extension://${extension.id}/options.html#usage`);
  await expect(settings.getByText(/Cloud 3.*Local 1/)).toBeVisible();
  await expect(settings.getByText(/Requests from separate profiles can add up/)).toBeVisible();
  await settings.getByRole('link', { name: 'Preferences' }).click();
  await settings.getByLabel('Interface language').selectOption('zh-CN');
  await settings.getByRole('link', { name: '用量与性能' }).click();
  await expect(settings.getByText(/云端 3 路.*本机 1 路/)).toBeVisible();
  await expect(settings.getByText(/多份配置.*叠加/)).toBeVisible();
  expect(extension.requests).toEqual([]);
});

test('D22 · an inactive article yields its turn until its tab is active again', async ({ extension }) => {
  const { settings, calls } = await heldModel(extension, local);
  await testSample(settings);
  await expect.poll(() => calls.length).toBe(1);
  const article = await startPage(extension, settings);
  const articleId = await settings.evaluate(async url => {
    const current = (await chrome.tabs.query({ active: true })).find(tab => tab.url === url);
    await chrome.tabs.create({ active: true, windowId: current!.windowId, url: 'about:blank' });
    return current!.id!;
  }, article.url());
  await expect.poll(() => settings.evaluate(async id => (await chrome.tabs.get(id)).active, articleId)).toBe(false);
  calls[0]!.finish(completion('第一次'));
  await expect(settings.getByText('第一次')).toBeVisible();
  await testSample(settings);
  await expect.poll(() => calls.length).toBe(2);
  expect((await calls[1]!.request.json()).messages[1].content).toBe('Good morning.');
  calls[1]!.finish(completion('第二次'));
  await expect(settings.getByText('第二次')).toBeVisible();
  expect(calls).toHaveLength(2);
  await article.bringToFront();
  await expect.poll(() => calls.length).toBe(3);
  const { id } = singleParagraph((await translationRequest(calls[2]!.request)).paragraphs);
  calls[2]!.finish(translated([{ id, text: '短句。' }]));
  await expect(article.getByText('短句。')).toBeVisible();
});

test('D42 · replacing the saved key during a host check withdraws a reserved sample', async ({ extension }) => {
  const { settings, calls } = await heldModel(extension);
  const editor = await newWindow(settings);
  const allow = await delayPermission(extension);
  const reservations = () => worker(extension).evaluate(async () =>
    (await chrome.storage.session.get<{ usageReservations?: unknown[] }>('usageReservations')).usageReservations?.length ?? 0);
  await testSample(settings);
  await expect.poll(reservations).toBe(1);
  await saveModel(editor, { ...customModel, apiKey: 'synthetic-replacement' });
  await allow();
  await expect(settings.getByRole('alert')).toContainText('Model settings changed');
  await expect.poll(reservations).toBe(0);
  expect(calls).toHaveLength(0);
});

for (const restore of [false, true]) test(
  'D21 · queued and active samples stop on host revocation' + (restore ? ' even after a new grant' : ''), async ({ extension }) => {
  const { settings, calls } = await heldModel(extension, local);
  await testSample(settings);
  await expect.poll(() => calls.length).toBe(1);
  const queued = await newWindow(settings);
  await testSample(queued);
  await expect(waiting(queued)).toBeVisible();
  expect(await settings.evaluate(() => chrome.permissions.remove({ origins: ['http://localhost/*'] }))).toBe(true);
  if (restore) {
    const grant = settings.evaluate(() => chrome.permissions.request({ origins: ['http://localhost:11434/*'] }));
    if (!await Promise.race([grant, settings.waitForTimeout(500).then(() => false)])) await extension.answerPermission(true);
    expect(await grant).toBe(true);
  }
  calls[0]!.finish(completion('早安'));
  await expect(queued.getByRole('alert')).toContainText('Allow access to localhost');
  await expect(settings.getByRole('alert')).toContainText('Allow access to localhost');
  expect(calls).toHaveLength(1);
});

test('D10/D21 · cache hits display while the only local slot is occupied, the missing slot waits', async ({ extension }) => {
  const { settings, calls } = await heldModel(extension, local);
  const url = 'https://reader.test/context';
  extension.mockModel(url, () => new Response('<p>First.</p><p>Middle.</p><p>Last.</p>', {
    headers: { 'Content-Type': 'text/html' },
  }));
  const article = await newWindow(settings, url);
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await expect.poll(() => calls.length).toBe(1);
  const { paragraphs } = await translationRequest(calls[0]!.request);
  expect(paragraphs.map(p => p.text)).toEqual(['First.', 'Middle.', 'Last.']);
  calls[0]!.finish(translated([
    { id: paragraphs[0]!.id, text: '开头。' }, { id: paragraphs[2]!.id, text: '结尾。' },
  ]));
  await expect(panel.getByText('2 completed')).toBeVisible();
  await panel.getByRole('button', { name: 'Restore original' }).click();
  await panel.close();
  await testSample(settings);
  await expect.poll(() => calls.length).toBe(2);
  const next = await extension.openPopup(article);
  await next.getByRole('button', { name: 'Translate this page' }).click();
  await expect(article.locator('p')).toHaveText(['First.开头。', 'Middle.', 'Last.结尾。']);
  await expect(next.getByText('1 pending')).toBeVisible();
  expect(calls).toHaveLength(2);
  calls[1]!.finish(completion('早安'));
  await expect.poll(() => calls.length).toBe(3);
  const middle = singleParagraph((await translationRequest(calls[2]!.request)).paragraphs);
  expect(middle.text).toBe('Middle.');
  calls[2]!.finish(translated([{ id: middle.id, text: '中段。' }]));
  await expect(article.locator('p')).toHaveText(['First.开头。', 'Middle.中段。', 'Last.结尾。']);
});

async function setConcurrency(settings: Page, kind: 'Cloud' | 'Local', value: number) {
  const input = settings.getByLabel(kind + ' requests');
  await input.fill(String(value));
  await input.press('Enter');
  await expect(settings.getByText('Concurrency settings saved')).toBeVisible();
}

test('D21/D22 · reducing concurrency before permission replies requeues unsent samples', async ({ extension }) => {
  const model = await heldModel(extension);
  const { calls, settings } = model;
  const permission = await worker(extension).evaluateHandle(() => {
    const granted = Promise.withResolvers<void>();
    const gate = { release: granted.resolve, waiting: 0 };
    const contains = chrome.permissions.contains.bind(chrome.permissions);
    chrome.permissions.contains = (async (origins: chrome.permissions.Permissions) => {
      const allowed = await contains(origins);
      gate.waiting++;
      await granted.promise;
      return allowed;
    }) as typeof contains;
    return gate;
  });
  const windows = [settings, await newWindow(settings), await newWindow(settings)];
  for (const [index, page] of windows.entries()) {
    await testSample(page);
    await expect.poll(() => permission.evaluate(gate => gate.waiting)).toBe(index + 1);
  }
  const editor = await newWindow(settings, settings.url() + '#usage');
  await setConcurrency(editor, 'Cloud', 1);
  await expect(editor.getByRole('region', { name: 'Today' })).toContainText('Reserved 92');
  for (const page of windows.slice(1)) await expect(waiting(page)).toBeVisible();
  expect(calls).toHaveLength(0);
  await permission.evaluate(gate => gate.release());
  for (let i = 0; i < 3; i++) {
    await expect.poll(() => calls.length).toBe(i + 1);
    calls[i]!.finish(completion('早安'));
  }
  for (const page of windows) await expect(page.getByText('早安')).toBeVisible();
  await expect(editor.getByRole('region', { name: 'Today' })).toContainText('Reserved 0');
  expect(model.peak).toBe(1);
});

test('D22 · reducing three cloud slots to one drains existing calls, raising to two admits a waiting sample', async ({ extension }) => {
  const model = await heldModel(extension);
  const { settings, calls, closed } = model;
  const windows = [settings];
  for (let i = 0; i < 5; i++) {
    if (i) windows.push(await newWindow(settings));
    await testSample(windows[i]!);
    if (i < 3) await expect.poll(() => calls.length).toBe(i + 1);
    else await expect(waiting(windows[i]!)).toBeVisible();
  }
  const editor = await newWindow(settings, settings.url() + '#usage');
  await setConcurrency(editor, 'Cloud', 1);
  expect(closed).toEqual([]);
  for (const i of [2, 1]) {
    calls[i]!.finish(completion('完成'));
    await expect(windows[i]!.getByText('完成')).toBeVisible();
    await expect(waiting(windows[3]!)).toBeVisible();
    expect(calls).toHaveLength(3);
  }
  await setConcurrency(editor, 'Cloud', 2);
  await expect.poll(() => calls.length).toBe(4);
  await expect(waiting(windows[4]!)).toBeVisible();
  expect(closed).toEqual([2, 1]);
  calls[3]!.finish(completion('第四'));
  await expect(windows[3]!.getByText('第四')).toBeVisible();
  await expect.poll(() => calls.length).toBe(5);
  await windows[4]!.close();
  await expect.poll(() => closed).toEqual([2, 1, 3, 4]);
  calls[0]!.finish(completion('完成'));
  await expect(settings.getByText('完成')).toBeVisible();
  expect(closed).toEqual([2, 1, 3, 4, 0]);
  expect(model.peak).toBe(3);
});

test('D21/D22 · selections, manual retries and samples alternate with two long pages on one local profile', async ({ extension }) => {
  const model = await heldModel(extension, local);
  const { calls, closed, settings } = model;
  const retry = await startPage(extension, settings, 'Retry this.');
  await expect.poll(() => calls.length).toBe(1);
  calls[0]!.finish(new Response(null, { status: 400 }));
  await expect(retry.getByRole('button', { name: 'Retry' })).toBeVisible();
  await startPage(extension, settings, 'Held.');
  await expect.poll(() => calls.length).toBe(2);
  const first = await startPage(extension, settings, ['First <span>chapter</span>.', 'First ending.']);
  const second = await startPage(extension, settings, ['Second chapter.', 'Second ending.']);
  await first.locator('span').first().selectText();
  await selectionButton(first).click();
  await expect(waiting(first)).toBeVisible();
  await retry.getByRole('button', { name: 'Retry' }).click();
  await expect(retry.getByText('Retrying…')).toBeVisible();
  await testSample(settings);
  await expect(waiting(settings)).toBeVisible();
  expect(closed).toEqual([0]);
  expect(calls).toHaveLength(2);
  async function finishPage(index: number, expected: string) {
    await expect.poll(() => calls.length).toBe(index + 1);
    const { id, text } = singleParagraph((await translationRequest(calls[index]!.request)).paragraphs);
    expect(text).toBe(expected);
    calls[index]!.finish(translated([{ id, text: '译' + text }]));
  }
  await finishPage(1, 'Held.');
  await expect.poll(() => calls.length).toBe(3);
  const lookup = await selectionRequest(calls[2]!.request);
  expect(lookup.text).toBe('chapter');
  calls[2]!.finish(selectionResult(lookup, '章节'));
  await expect(first.getByRole('dialog')).toContainText('章节');
  await finishPage(3, 'First chapter.');
  await finishPage(4, 'Retry this.');
  await finishPage(5, 'Second chapter.');
  await expect.poll(() => calls.length).toBe(7);
  expect((await calls[6]!.request.json()).messages[1].content).toBe('Good morning.');
  calls[6]!.finish(completion('早上好'));
  await finishPage(7, 'First ending.');
  await finishPage(8, 'Second ending.');
  await expect(first.locator('p').last()).toHaveText('First ending.译First ending.');
  await expect(second.locator('p').last()).toHaveText('Second ending.译Second ending.');
  expect(model.peak).toBe(1);
  expect(closed).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
});

test('D22 · raising the local limit fills an active article immediately and respects a later pause', async ({ extension }) => {
  const model = await heldModel(extension, local);
  const { calls, settings, closed } = model;
  const article = await startPage(extension, settings, ['Alpha.', 'Beta.', 'Gamma.', 'Delta.']);
  await expect.poll(() => calls.length).toBe(1);
  await settings.getByRole('link', { name: 'Usage and performance' }).click();
  await setConcurrency(settings, 'Local', 2);
  await expect.poll(() => calls.length).toBe(2);
  expect(closed).toEqual([]);
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Pause' }).click();
  await expect(panel.getByRole('heading', { name: 'Paused' })).toBeVisible();
  await panel.close();
  await setConcurrency(settings, 'Local', 3);
  async function finish(index: number, source: string) {
    const { id, text } = singleParagraph((await translationRequest(calls[index]!.request)).paragraphs);
    expect(text).toBe(source);
    calls[index]!.finish(translated([{ id, text: '译' + text }]));
    await expect(article.locator('p').nth(index)).toHaveText(text + '译' + text);
  }
  await finish(1, 'Beta.');
  await finish(0, 'Alpha.');
  expect(calls).toHaveLength(2);
  const reopened = await extension.openPopup(article);
  await expect(reopened.getByRole('heading', { name: 'Paused' })).toBeVisible();
  await reopened.getByRole('button', { name: 'Resume' }).click();
  await expect.poll(() => calls.length).toBe(4);
  await finish(2, 'Gamma.');
  await finish(3, 'Delta.');
  await expect(reopened.getByText('4 completed')).toBeVisible();
  expect(model.peak).toBe(2);
});

test('D22 · changing a waiting selection and cancelling a queued article discard both before local capacity grows', async ({ extension }) => {
  const model = await heldModel(extension, local);
  const { settings, closed, calls } = model;
  await testSample(settings);
  await expect.poll(() => calls.length).toBe(1);
  const article = await startPage(extension, settings, 'Choose <span>another</span> sentence.');
  await article.locator('p').selectText();
  await selectionButton(article).click();
  await expect(waiting(article)).toBeVisible();
  await article.locator('span').first().selectText();
  await expect(waiting(article)).toHaveCount(0);
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Cancel' }).click();
  await expect(panel.getByText('1 cancelled')).toBeVisible();
  await panel.close();
  await article.locator('span').first().selectText();
  await selectionButton(article).click();
  await expect(waiting(article)).toBeVisible();
  const editor = await newWindow(settings, settings.url() + '#usage');
  await setConcurrency(editor, 'Local', 2);
  await expect.poll(() => calls.length).toBe(2);
  const lookup = await selectionRequest(calls[1]!.request);
  expect(lookup.text).toBe('another');
  calls[1]!.finish(selectionResult(lookup, '另一'));
  await expect(article.getByRole('dialog')).toContainText('另一');
  calls[0]!.finish(completion('早安'));
  await expect(settings.getByText('早安')).toBeVisible();
  const reopened = await extension.openPopup(article);
  await expect(reopened.getByText('1 cancelled')).toBeVisible();
  expect(closed).toEqual([1, 0]);
  expect(model.peak).toBe(2);
  expect(calls).toHaveLength(2);
});

test('D22/D26 · account stops reach queued samples immediately even after a limit reduction', async ({ extension }) => {
  const { settings, calls } = await heldModel(extension);
  const windows = [settings];
  for (let i = 0; i < 4; i++) {
    if (i) windows.push(await newWindow(settings));
    await testSample(windows[i]!);
    if (i < 3) await expect.poll(() => calls.length).toBe(i + 1);
    else await expect(waiting(windows[i]!)).toBeVisible();
  }
  const editor = await newWindow(settings, settings.url() + '#usage');
  await setConcurrency(editor, 'Cloud', 1);
  // Save the cooldown before the concurrent stop interrupts the other transfers.
  calls[0]!.finish(new Response(null, { status: 429, headers: { 'Retry-After': '2' } }));
  await expect(settings.getByRole('alert')).toContainText('Rate limit');
  const start = Date.now();
  calls[2]!.finish(Response.json({ error: { message: 'private ' + customModel.apiKey } }, { status: 401 }));
  for (const page of windows.slice(1)) {
    await expect(page.getByRole('alert')).toContainText('API key');
    await expect(page.locator('body')).not.toContainText(customModel.apiKey);
  }
  calls[1]!.finish(completion('较早的试译'));
  await expect(windows[1]!.getByText('较早的试译')).toHaveCount(0);
  await testSample(settings);
  await expect(settings.getByRole('alert')).toContainText('Rate limit');
  expect(calls).toHaveLength(3);
  const verify = await newWindow(settings);
  const list = verify.getByRole('button', { name: 'Load models' });
  await list.click();
  await expect(verify.getByRole('alert')).toContainText('Rate limit');
  await new Promise(resolve => setTimeout(resolve, Math.max(0, start + 2000 - Date.now())));
  await list.click();
  await expect(verify.getByRole('alert')).toContainText('API key');
  await testSample(settings);
  await expect.poll(() => calls.length).toBe(4);
  calls[3]!.finish(completion('修复完成'));
  await expect(settings.getByText('修复完成')).toBeVisible();
  await list.click();
  await expect(verify.getByLabel('Available models')).toContainText('while-busy');
  expect(calls).toHaveLength(4);
});

test('D26 · a repair sample cannot clear a newer credit stop on the same revision', async ({ extension }) => {
  const { settings, calls } = await heldModel(extension);
  await testSample(settings);
  await expect.poll(() => calls.length).toBe(1);
  calls[0]!.finish(new Response(null, { status: 401 }));
  await expect(settings.getByRole('alert')).toContainText('API key');
  const other = await newWindow(settings);
  await testSample(settings);
  await expect.poll(() => calls.length).toBe(2);
  await testSample(other);
  await expect.poll(() => calls.length).toBe(3);
  calls[2]!.finish(Response.json({ error: { code: 'insufficient_quota' } }, { status: 429 }));
  await expect(other.getByRole('alert')).toContainText('quota');
  await expect(settings.getByRole('alert')).toContainText('quota');
  calls[1]!.finish(completion('早安'));
  await expect(settings.getByText('早安')).toHaveCount(0);
  const verify = await newWindow(settings);
  const list = verify.getByRole('button', { name: 'Load models' });
  await list.click();
  await expect(verify.getByRole('alert')).toContainText('quota');
  await testSample(other);
  await expect.poll(() => calls.length).toBe(4);
  calls[3]!.finish(completion('修复后'));
  await expect(other.getByText('修复后')).toBeVisible();
  await list.click();
  await expect(verify.getByLabel('Available models')).toContainText('while-busy');
  expect(calls).toHaveLength(4);
});

test('D19/D22 · a queued article uses the latest batch limits when it gets a shared slot', async ({ extension }) => {
  const { settings, calls } = await heldModel(extension, local);
  await testSample(settings);
  await expect.poll(() => calls.length).toBe(1);
  const url = 'https://reader.test/queued';
  const texts = ['First.', 'Second.', 'Third.', 'Last.'];
  extension.mockModel(url, () => new Response(texts.map(text => '<p>' + text + '</p>').join(''), {
    headers: { 'Content-Type': 'text/html' },
  }));
  const article = await newWindow(settings, url);
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await expect(panel.getByText('4 pending')).toBeVisible();
  await panel.close();
  const editor = await newWindow(settings, settings.url() + '#usage');
  await editor.getByLabel('Paragraphs per batch').fill('2');
  await editor.getByLabel('Unicode code points per batch').fill('12');
  await editor.getByRole('button', { name: 'Save batch settings' }).click();
  await expect(editor.getByText('Batch settings saved')).toBeVisible();
  // Every issued reservation is observable in this isolated extension
  // session. The obsolete four-item batch should not get one, even briefly.
  const reservations = await editor.evaluateHandle(() => {
    const ids = new Set<string>();
    chrome.storage.session.onChanged.addListener(({ usageReservations }) => {
      const entries = usageReservations?.newValue as { page?: string; id: string }[] | undefined;
      for (const entry of entries ?? []) if (entry.page) ids.add(entry.id);
    });
    return ids;
  });
  expect(calls).toHaveLength(1);
  calls[0]!.finish(completion('早安'));
  for (const [i, batch] of [['First.'], ['Second.'], ['Third.', 'Last.']].entries()) {
    await expect.poll(() => calls.length).toBe(i + 2);
    const call = calls[i + 1]!;
    const { paragraphs } = await translationRequest(call.request);
    expect(paragraphs.map(item => item.text)).toEqual(batch);
    call.finish(translated(paragraphs.map(({ id, text }) => ({ id, text: '译' + text }))));
  }
  await expect(article.locator('p')).toHaveText(texts.map(text => text + '译' + text));
  expect(await reservations.evaluate(ids => ids.size)).toBe(3);
  expect(calls).toHaveLength(4);
});

test('D30/D39 · an overflowing day cannot poison the next day after a worker restart', async ({ extension }) => {
  const { settings, calls } = await heldModel(extension);
  for (const [index, total] of [1, Number.MAX_SAFE_INTEGER].entries()) {
    await testSample(settings);
    await expect.poll(() => calls.length).toBe(index + 1);
    calls[index]!.finish(Response.json({ usage: { total_tokens: total }, choices: [{ message: { content: '早安' } }] }));
    await expect(settings.getByText('早安')).toBeVisible();
  }
  await stopWorker(extension);
  await testSample(settings);
  await expect(settings.getByRole('alert')).toContainText('Statistics may be incomplete');
  expect(calls).toHaveLength(2);
  await worker(extension).evaluate(() => {
    const tomorrow = new Date().setHours(36, 0, 0, 0);
    Date.now = () => tomorrow;
  });
  await testSample(settings);
  await expect.poll(() => calls.length).toBe(3);
  calls[2]!.finish(completion('新的一天'));
  await expect(settings.getByText('新的一天')).toBeVisible();
});

test('D39 · a damaged daily switch and value block samples until repaired from Settings', async ({ extension }) => {
  const { settings, calls } = await heldModel(extension);
  await settings.evaluate(() => chrome.storage.local.set({ limitDay: 0, dailyTokenLimit: 'broken' }));
  await testSample(settings);
  await expect(settings.getByRole('alert')).toContainText('Statistics may be incomplete');
  const editor = await newWindow(settings, settings.url() + '#usage');
  await expect(editor.getByRole('alert')).toContainText('A saved limit is invalid');
  await expect(editor.getByLabel('Limit each day')).toBeChecked();
  await editor.getByLabel('Tokens per day').fill('92');
  await editor.getByRole('button', { name: 'Save token limits' }).click();
  await expect(editor.getByText('Token limits saved')).toBeVisible();
  expect(calls).toHaveLength(0);
  await testSample(settings);
  await expect.poll(() => calls.length).toBe(1);
  calls[0]!.finish(completion('早安'));
  await expect(settings.getByText('早安')).toBeVisible();
});
