import type { Page } from '@playwright/test';
import { cacheEntries } from './cache';
import { allowIncognito, expect, test } from './extension';
import { addTerm } from './glossary';
import { customModel, notes, openSettings, saveModel } from './models';
import { addPrompt } from './prompts';
import { completion } from './reading';
import { allowModel, closeSelection, openSelection, selectionArticle, selectionRequest } from './selection';

async function prompt(settings: Page) {
  await settings.getByRole('link', { name: 'Custom prompts' }).click();
  await addPrompt(settings, 'Manual', 'PRIVATE_PROMPT');
  await settings.getByRole('button', { name: /Set as default/ }).click();
  await expect(settings.getByText('Default', { exact: true })).toBeVisible();
}

test.describe('Restart', () => {
  test.use({ loadAtStartup: true });

  test('D09/D41 · reuse the whole direct translation after restart, restoring local terms and commands', async ({ extension }) => {
    const html = '<section><p>Read PRIVATE_SOURCE in Port.</p><p id="local">Port.</p><p>Run <code>PRIVATE_COMMAND</code>.</p></section>';
    const article = await selectionArticle(extension, html);
    const settings = await openSettings(extension, article);
    await prompt(settings);
    await settings.getByRole('link', { name: 'Glossary' }).click();
    await addTerm(settings, { source: 'Port', translation: '本地接口' });
    const bodies: string[] = [];
    extension.mockModel(customModel.baseUrl, async request => {
      const body = await request.text();
      bodies.push(body);
      const { id, mode } = JSON.parse(JSON.parse(body).messages[1].content);
      return completion(JSON.stringify({ id, mode, text: '请在[[CODE_0]]阅读。\n\n运行[[CODE_2]]。', extra: 'PRIVATE_EXTRA' }));
    });
    const result = '请在本地接口阅读。\n\n本地接口.\n\n运行PRIVATE_COMMAND。';
    const first = await openSelection(extension, article, 'section');
    await expect(first).toContainText(result);
    await closeSelection(article);
    expect(bodies).toHaveLength(1);
    const input = JSON.parse(JSON.parse(bodies[0]!).messages[1].content);
    expect(input).toEqual({
      id: expect.any(String), mode: 'translation', target: 'Simplified Chinese', prompt: 'PRIVATE_PROMPT',
      text: 'Read PRIVATE_SOURCE in [[CODE_0]].\n\nRun [[CODE_2]].',
    });
    expect(bodies[0]).not.toMatch(/COMMAND|本地接口|Port|reader\.test|synthetic-/);
    await expect.poll(() => cacheEntries(settings)).toHaveLength(1);
    const stored = await cacheEntries(settings);
    const record = JSON.stringify(stored);
    expect(record).toContain('请在');
    expect(record).not.toContain(input.id);
    expect(record).not.toMatch(/PRIVATE|本地接口|Port|reader\.test|synthetic-/);
    const worker = extension.context.serviceWorkers().find(w => w.url().includes(extension.id))!;
    const reads = await worker.evaluateHandle(() => {
      const counter = { total: 0 };
      const get = IDBObjectStore.prototype.get;
      IDBObjectStore.prototype.get = function (key) {
        if (this.transaction.db.name === 'translation-cache') counter.total++;
        return get.call(this, key);
      };
      return counter;
    });
    await expect(await openSelection(extension, article, '#local')).toContainText('本地接口.');
    expect(await reads.evaluate(counter => counter.total)).toBe(0);
    await closeSelection(article);
    expect(await cacheEntries(settings)).toEqual(stored);
    await extension.restart();
    const next = extension.context.pages()[0]!;
    await extension.context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://reader.test' });
    await next.route('https://reader.test/**', route => route.fulfill({ contentType: 'text/html', body: html }));
    await next.goto('https://reader.test/reopen');
    const replay = await openSelection(extension, next, 'section', true);
    await expect(replay).toContainText(result);
    await replay.getByRole('button', { name: 'Copy', exact: true }).click();
    await expect(replay).toContainText('Copied');
    expect(await next.evaluate(() => navigator.clipboard.readText())).toBe(result);
    expect(bodies).toHaveLength(1);
  });
});

for (const protocol of ['https', 'http']) {
  test('D07/D09 · a changed command or partial selection cannot reuse another direct result over ' + protocol, async ({ extension }) => {
    const html = '<section><p>Run <code>PRIVATE_FIRST</code>.</p><p id="last">Finish now.</p></section>';
    const article = await selectionArticle(extension, html);
    if (protocol === 'http') {
      await article.route('http://reader.test/**', route => route.fulfill({ contentType: 'text/html', body: html }));
      await article.goto('http://reader.test/plain');
    }
    const sent: string[] = [];
    extension.mockModel(customModel.baseUrl, async request => {
      const { id, mode, text } = JSON.parse((await request.json()).messages[1].content);
      sent.push(text);
      const answer = (text.includes('Run') ? '运行[[CODE_0]]。\n\n' : '') + '结束 ' + sent.length;
      return completion(JSON.stringify({ id, mode, text: answer }));
    });
    await expect(await openSelection(extension, article, 'section', true)).toContainText('运行PRIVATE_FIRST。\n\n结束 1');
    await closeSelection(article);
    await article.locator('code').evaluate(node => { node.textContent = 'PRIVATE_SECOND'; });
    await expect(await openSelection(extension, article, 'section')).toContainText('运行PRIVATE_SECOND。\n\n结束 2');
    await closeSelection(article);
    await expect(await openSelection(extension, article, '#last')).toContainText('结束 3');
    await closeSelection(article);
    await expect(await openSelection(extension, article, 'section')).toContainText('运行PRIVATE_SECOND。\n\n结束 2');
    const full = 'Run [[CODE_0]].\n\nFinish now.';
    expect(sent).toEqual([full, full, 'Finish now.']);
  });
}

async function choose(settings: Page, label: string) {
  await settings.bringToFront();
  await settings.getByRole('link', { name: 'Advanced' }).click();
  await settings.getByRole('combobox', { name: 'Selection model' }).selectOption({ label });
}

test('D10 · switching to the same explicit account cannot display or persist a late shared result', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Read this passage.</p>');
  const settings = await openSettings(extension, article);
  await prompt(settings);
  const held = Promise.withResolvers<void>();
  let sent = 0;
  extension.mockModel(customModel.baseUrl, async request => {
    const { id, mode } = JSON.parse((await request.json()).messages[1].content);
    const call = ++sent;
    if (call === 1) await held.promise;
    return completion(JSON.stringify({ id, mode, text: '共享 ' + call }));
  });
  const dialog = await openSelection(extension, article, 'p');
  try {
    await expect.poll(() => sent).toBe(1);
    await choose(settings, customModel.name);
    await article.bringToFront();
  } finally {
    held.resolve();
  }
  await expect(dialog.getByRole('alert')).toContainText(/changed.*select/i);
  await closeSelection(article);
  await choose(settings, 'Share with page translation');
  await expect(await openSelection(extension, article, 'p')).toContainText('共享 2');
  await expect.poll(() => cacheEntries(settings)).toHaveLength(1);
  expect(JSON.stringify(await cacheEntries(settings))).not.toContain('共享 1');
});

test('D07/D09/D41 · only shared translations follow prompt edits, including when explicitly choosing the same account', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Read this passage.</p>');
  const settings = await openSettings(extension, article);
  await settings.getByRole('button', { name: 'Add model' }).click();
  await saveModel(settings, notes);
  await allowModel(extension, settings, notes);
  await prompt(settings);
  const sent: unknown[] = [];
  for (const model of [customModel, notes]) {
    extension.mockModel(model.baseUrl, async request => {
      const body = await request.json();
      const input = JSON.parse(body.messages[1].content);
      sent.push([request.url, request.headers.get('authorization'), body.model, input]);
      const { id, mode } = input;
      return completion(JSON.stringify({ id, mode, text: '直译 ' + sent.length }));
    });
  }
  async function read(expected: number) {
    const dialog = await openSelection(extension, article, 'p');
    await expect(dialog).toContainText('直译 ' + expected);
    await closeSelection(article);
    expect(sent).toHaveLength(expected);
    await settings.bringToFront();
  }
  await read(1);
  await choose(settings, customModel.name);
  await read(2);
  await settings.getByRole('link', { name: 'Custom prompts' }).click();
  await settings.getByRole('button', { name: 'Edit Manual' }).click();
  await settings.getByLabel('Prompt text').fill('PRIVATE_REVISED');
  await settings.getByRole('button', { name: 'Save prompt' }).click();
  await expect(settings.getByRole('status')).toHaveText('Prompt saved');
  await read(2);
  await choose(settings, 'Share with page translation');
  await read(3);
  await choose(settings, notes.name);
  await read(4);
  await read(4);
  const stored = await cacheEntries(settings);
  expect(stored).toHaveLength(4);
  expect(JSON.stringify(stored)).not.toMatch(/PRIVATE_|synthetic-|passage|reader\.test|model\.test|notes\.test/);
  expect(await settings.evaluate(() => chrome.permissions.remove({ origins: ['https://notes.test/*'] }))).toBe(true);
  await expect((await openSelection(extension, article, 'p')).getByRole('alert')).toContainText(/notes\.test/);
  expect(await cacheEntries(settings)).toEqual(stored);
  const call = (model: typeof customModel, prompt?: string) => [
    model.baseUrl + '/chat/completions', 'Bearer ' + model.apiKey, model.modelId, {
      id: expect.any(String), mode: 'translation', target: 'Simplified Chinese', text: 'Read this passage.',
      ...(prompt ? { prompt } : {}),
    },
  ];
  expect(sent).toEqual([call(customModel, 'PRIVATE_PROMPT'), call(customModel), call(customModel, 'PRIVATE_REVISED'), call(notes)]);
});

test('D10 · retry bypasses another tab’s hit and replaces it with the whole accepted selection', async ({ extension }) => {
  const html = '<section><p>Start here.</p><p>Port.</p><p>Run <code>PRIVATE_COMMAND</code>.</p></section>';
  const article = await selectionArticle(extension, html);
  const settings = await openSettings(extension, article);
  await settings.getByRole('link', { name: 'Glossary' }).click();
  await addTerm(settings, { source: 'Port', translation: '端口' });
  const sent: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const { id, mode, text } = JSON.parse((await request.json()).messages[1].content);
    sent.push(text);
    const answer = sent.length === 1 ? '错段[[CODE_1]]。\n\n运行。' : '开始 ' + sent.length + '\n\n运行[[CODE_1]]。';
    return completion(JSON.stringify({ id, mode, text: answer }));
  });
  const dialog = await openSelection(extension, article, 'section');
  const retry = dialog.getByRole('button', { name: 'Retry' });
  await expect(retry).toBeVisible();
  expect(await cacheEntries(settings)).toHaveLength(0);
  const other = await extension.context.newPage();
  await other.route('https://reader.test/**', route => route.fulfill({ contentType: 'text/html', body: html }));
  await other.goto('https://reader.test/other');
  await expect(await openSelection(extension, other, 'section', true)).toContainText('开始 2\n\n端口.\n\n运行PRIVATE_COMMAND。');
  await expect.poll(() => cacheEntries(settings)).toHaveLength(1);
  await closeSelection(other);
  await article.bringToFront();
  await retry.click();
  await expect(dialog).toContainText('开始 3\n\n端口.\n\n运行PRIVATE_COMMAND。');
  await closeSelection(article);
  await expect(await openSelection(extension, article, 'section')).toContainText('开始 3\n\n端口.\n\n运行PRIVATE_COMMAND。');
  expect(sent).toEqual(Array(3).fill('Start here.\n\nRun [[CODE_1]].'));
  expect(await cacheEntries(settings)).toHaveLength(1);
});

test('D40 · private windows cannot read or update the ordinary direct result', async ({ extension }) => {
  await allowIncognito(extension);
  const html = '<p>Read the note.</p>';
  const article = await selectionArticle(extension, html);
  const settings = await openSettings(extension, article);
  let calls = 0;
  extension.mockModel(customModel.baseUrl, async request => {
    const { id, mode } = JSON.parse((await request.json()).messages[1].content);
    return completion(JSON.stringify({ id, mode, text: '直译 ' + ++calls }));
  });
  await expect(await openSelection(extension, article, 'p')).toContainText('直译 1');
  await closeSelection(article);
  await expect.poll(() => cacheEntries(settings)).toHaveLength(1);
  const original = await cacheEntries(settings);
  extension.mockModel('https://reader.test', () => new Response(html, { headers: { 'Content-Type': 'text/html' } }));
  for (const call of [2, 3]) {
    const url = 'https://reader.test/private' + call;
    const window = await settings.evaluate(url => chrome.windows.create({ url, incognito: true }), url);
    expect(window?.incognito).toBe(true);
    const find = () => extension.context.pages().find(page => page.url() === url);
    await expect.poll(() => !!find()).toBe(true);
    const page = find()!;
    await expect(await openSelection(extension, page, 'p', true)).toContainText('直译 ' + call);
    await closeSelection(page);
    expect(await cacheEntries(settings)).toEqual(original);
  }
  await expect(await openSelection(extension, article, 'p')).toContainText('直译 1');
  expect(calls).toBe(3);
});

test('D41 · a model echoing the private writing prompt cannot put that text in storage', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Read this passage.</p>');
  const settings = await openSettings(extension, article);
  await prompt(settings);
  let calls = 0;
  extension.mockModel(customModel.baseUrl, async request => {
    const { id, mode, prompt } = JSON.parse((await request.json()).messages[1].content);
    const text = ++calls === 1 ? '阅读此段。 ' + prompt : '阅读此段。';
    return completion(JSON.stringify({ id, mode, text }));
  });
  await expect(await openSelection(extension, article, 'p')).toContainText('阅读此段。');
  await closeSelection(article);
  await expect(await openSelection(extension, article, 'p')).toContainText('阅读此段。');
  await closeSelection(article);
  await expect.poll(() => cacheEntries(settings)).toHaveLength(1);
  expect(JSON.stringify(await cacheEntries(settings))).not.toContain('PRIVATE_PROMPT');
  expect(calls).toBe(2);
});

test('D10 · dismissing or changing a selection drops the entire result before caching', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p id="first">Start here.</p><p id="last">Finish now.</p>');
  const settings = await openSettings(extension, article);
  const caught: AbortSignal[] = [];
  const gates = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  extension.mockModel(customModel.baseUrl, async request => {
    const { id, mode } = JSON.parse((await request.json()).messages[1].content);
    const call = caught.length;
    caught.push(request.signal);
    await gates[call]?.promise;
    return completion(JSON.stringify({ id, mode, text: '收到 ' + call }));
  });
  for (const [index, gate] of gates.entries()) {
    const dialog = await openSelection(extension, article, '#first');
    try {
      await expect.poll(() => caught[index]?.aborted).toBe(false);
      if (index === 0) await closeSelection(article);
      else await article.locator('#last').selectText();
      await expect(dialog).toHaveCount(0);
      await expect.poll(() => caught[index]?.aborted).toBe(true);
    } finally {
      gate.resolve();
    }
  }
  await expect(await openSelection(extension, article, '#first')).toContainText('收到 2');
  await closeSelection(article);
  await expect(await openSelection(extension, article, '#first')).toContainText('收到 2');
  expect(caught).toHaveLength(3);
  const stored = await cacheEntries(settings);
  expect(stored).toHaveLength(1);
  expect(JSON.stringify(stored)).toContain('收到 2');
});

test('D09/D41 · a damaged paragraph rejects the entire cached selection', async ({ extension }) => {
  const article = await selectionArticle(extension, '<section><p>Read this.</p><p>Run <code>PRIVATE_COMMAND</code>.</p></section>');
  const settings = await openSettings(extension, article);
  const sent: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const { id, mode, text } = JSON.parse((await request.json()).messages[1].content);
    sent.push(text);
    return completion(JSON.stringify({ id, mode, text: '阅读 ' + sent.length + '\n\n运行[[CODE_0]]。' }));
  });
  async function read(call: number) {
    await expect(await openSelection(extension, article, 'section')).toContainText('阅读 ' + call + '\n\n运行PRIVATE_COMMAND。');
    await closeSelection(article);
    await expect.poll(async () => (await cacheEntries(settings))[0]?.value.text).toContain('阅读 ' + call);
  }
  await read(1);
  const [entry] = await cacheEntries(settings);
  for (const invalid of [
    { text: '错段[[CODE_0]]。\n\n运行。' },
    { text: '阅读\n\n\u2800[[CODE_0]]' },
    { text: '阅读\n\n运行[[CODE_0]' },
    { text: customModel.apiKey + '\n\n运行[[CODE_0]]。' },
    { text: '阅读\n\n运行[[CODE_0]]。', id: 'stale' },
  ]) {
    await settings.evaluate(({ key, value }) => new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('translation-cache');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction('entries', 'readwrite');
        tx.objectStore('entries').put(value, key);
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = () => reject(tx.error);
      };
    }), { key: String(entry!.key), value: { ...entry!.value, text: JSON.stringify(invalid) } });
    await read(sent.length + 1);
  }
  await read(6);
  expect(sent).toEqual(Array(6).fill('Read this.\n\nRun [[CODE_0]].'));
});

test('D09/D41 · do not cache an operation identifier echoed in a direct translation', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Select this phrase.</p>');
  const settings = await openSettings(extension, article);
  const sent: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const { id, mode } = await selectionRequest(request);
    expect(mode).toBe('translation');
    sent.push(id);
    return completion(JSON.stringify({ id, mode, text: '译文 ' + id }));
  });
  for (let i = 0; i < 2; i++) {
    const dialog = await openSelection(extension, article, 'p');
    await expect(dialog).toContainText('译文 ');
    expect(sent).toHaveLength(i + 1);
    await expect(dialog).toContainText(sent[i]!);
    await closeSelection(article);
    expect(await cacheEntries(settings)).toHaveLength(0);
  }
});
