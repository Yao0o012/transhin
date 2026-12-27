import { cacheEntries } from './cache';
import { allowIncognito, expect, test } from './extension';
import { addTerm } from './glossary';
import { customModel, notes, openSettings, saveModel } from './models';
import { completion } from './reading';
import { allowModel, closeSelection, openSelection, selectionArticle, selectionRequest, selectionButton } from './selection';

test('D09/D41 · word hits rebuild the current labels, term and clipboard from meanings alone', async ({ extension }) => {
  const article = await selectionArticle(extension,
    '<p>PRIVATE_BEFORE. The port forwards to the <em>port</em>. PRIVATE_AFTER.</p>');
  await extension.context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://reader.test' });
  const settings = await openSettings(extension, article);
  await settings.getByRole('link', { name: 'Glossary' }).click();
  await addTerm(settings, { source: 'port', translation: '本地接口' });
  const bodies: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const body = await request.text();
    bodies.push(body);
    const { id, mode } = JSON.parse(JSON.parse(body).messages[1].content);
    return completion(JSON.stringify({ id, mode, text: '端口', alternatives: ['港口', '左舷'], note: 'PRIVATE_EXTRA' }));
  });
  const dialog = await openSelection(extension, article, 'em');
  await expect(dialog).toContainText('My term\n本地接口\nIn this sentence\n端口\nOther common meanings\n港口\n左舷');
  await closeSelection(article);
  await settings.bringToFront();
  await settings.getByRole('link', { name: 'Preferences' }).click();
  await settings.getByLabel('Interface language').selectOption('zh-CN');
  await expect(settings.getByRole('link', { name: '用户术语表' })).toBeVisible();
  await openSelection(extension, article, 'em', true);
  const result = '我的术语\n本地接口\n当前语境\n端口\n其他常见释义\n港口\n左舷';
  await expect(dialog).toContainText(result);
  await dialog.getByRole('button', { name: '复制', exact: true }).click();
  await expect(dialog).toContainText('已复制');
  expect(await article.evaluate(() => navigator.clipboard.readText())).toBe(result);
  expect(bodies).toHaveLength(1);
  expect(bodies[0]).not.toMatch(/PRIVATE|本地接口|reader\.test|synthetic-/);
  const input = JSON.parse(JSON.parse(bodies[0]!).messages[1].content);
  expect(input).toEqual({
    id: expect.any(String), mode: 'word', target: 'Simplified Chinese', text: 'port',
    sentence: 'The port forwards to the port.', offset: 25,
  });
  const entries = await cacheEntries(settings);
  expect(entries).toHaveLength(1);
  const stored = JSON.stringify(entries);
  expect(stored).toContain('端口');
  expect(stored).toContain('港口');
  expect(stored).not.toContain(input.id);
  expect(stored).not.toMatch(/PRIVATE|reader\.test|synthetic-|port|My term|本地接口|当前语境|In this sentence|Other common meanings/);
});

test('D10 · retry skips a word hit from another tab and replaces it only with a valid result', async ({ extension }) => {
  const html = '<p>Use this <em>port</em>.</p>';
  const first = await selectionArticle(extension, html);
  const sent: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const { id, mode } = JSON.parse((await request.json()).messages[1].content);
    sent.push(id);
    return completion(JSON.stringify({ id: sent.length === 1 ? 'other' : id, mode, text: '词义 ' + sent.length }));
  });
  const dialog = await openSelection(extension, first, 'em');
  const retry = dialog.getByRole('button', { name: 'Retry' });
  await expect(retry).toBeVisible();
  const other = await extension.context.newPage();
  await other.route('https://reader.test/**', route => route.fulfill({ contentType: 'text/html', body: html }));
  await other.goto('https://reader.test/second');
  await expect(await openSelection(extension, other, 'em', true)).toContainText('词义 2');
  await closeSelection(other);
  await first.bringToFront();
  await retry.click();
  await expect(dialog).toContainText('词义 3');
  await closeSelection(first);
  await expect(await openSelection(extension, first, 'em')).toContainText('词义 3');
  expect(new Set(sent).size).toBe(3);
  expect(sent).toHaveLength(3);
});

test('D09/D41 · discard damaged word records before requesting a fresh meaning', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Use this <em>port</em>.</p>');
  const settings = await openSettings(extension, article);
  let sent = 0;
  extension.mockModel(customModel.baseUrl, async request => {
    const { id, mode } = JSON.parse((await request.json()).messages[1].content);
    return completion(JSON.stringify({ id, mode, text: '词义 ' + ++sent }));
  });
  await expect(await openSelection(extension, article, 'em')).toContainText('词义 1');
  await closeSelection(article);
  await expect.poll(() => cacheEntries(settings)).toHaveLength(1);
  const [entry] = await cacheEntries(settings);
  await settings.evaluate(({ key, value }) => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('translation-cache');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('entries', 'readwrite');
      tx.objectStore('entries').put({ ...value, text: '{' }, key);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = () => reject(tx.error);
    };
  }), { key: String(entry!.key), value: entry!.value });
  await expect(await openSelection(extension, article, 'em')).toContainText('词义 2');
  await closeSelection(article);
  await expect(await openSelection(extension, article, 'em')).toContainText('词义 2');
  expect(sent).toBe(2);
});

test('D09 · isolate sentence, occurrence, general meaning, partial words and language', async ({ extension }) => {
  const article = await selectionArticle(extension, `
    <p>The <em id="one">port</em> faces the <em id="two">port</em>.</p>
    <p>The <em id="new">port</em> is blocked.</p>
    <p>PRIVATE_MISSING <em id="general">port</em></p><p>We sup<em id="part">port</em> this.</p>`);
  const settings = await openSettings(extension, article);
  await settings.getByRole('link', { name: 'Glossary' }).click();
  await addTerm(settings, { source: 'port', translation: '本地接口' });
  const sent: unknown[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const input = JSON.parse((await request.json()).messages[1].content);
    sent.push(input);
    const { id, mode } = input;
    return completion(JSON.stringify({ id, mode, text: '释义 ' + sent.length, alternatives: ['其他 ' + sent.length] }));
  });
  const general = 'No sentence context · General meaning';
  const term = 'My term\n本地接口\n';
  const context = 'In this sentence';
  await article.bringToFront();
  for (const name of ['one', 'two', 'new', 'general', 'part']) {
    await article.locator('#' + name).selectText();
    await expect(selectionButton(article)).toBeVisible();
  }
  expect(sent).toEqual([]);
  await article.mouse.click(2, 2);
  for (const [selector, index, label] of [
    ['#one', 1, term + context], ['#two', 2, term + context], ['#new', 3, term + context],
    ['#general', 4, term + general], ['#part', 5, general],
  ] as const) {
    for (const shortcut of [false, true]) {
      const dialog = await openSelection(extension, article, selector, shortcut);
      const extra = index <= 3 ? '\nOther common meanings\n其他 ' + index : '';
      await expect(dialog.getByRole('status').filter({ hasText: '释义' })).toHaveText(label + '\n释义 ' + index + extra);
      await closeSelection(article);
      expect(sent).toHaveLength(index);
    }
  }
  const panel = await extension.openPopup(article);
  await panel.getByRole('combobox', { name: 'Target language' }).selectOption('Traditional Chinese');
  await panel.close();
  expect(sent).toHaveLength(5);
  await expect(await openSelection(extension, article, '#one')).toContainText('In this sentence\n释义 6');
  const word = { id: expect.any(String), mode: 'word', text: 'port', target: 'Simplified Chinese' };
  const sentence = 'The port faces the port.';
  expect(sent).toEqual([
    { ...word, sentence, offset: 4 }, { ...word, sentence, offset: 19 },
    { ...word, sentence: 'The port is blocked.', offset: 4 }, word, word,
    { ...word, target: 'Traditional Chinese', sentence, offset: 4 },
  ]);
  const stored = JSON.stringify(await cacheEntries(settings));
  expect(stored).not.toMatch(/PRIVATE|port|本地接口|其他 [45]|General meaning/);
});

test('D07/D41 · only the current account revision and applicable glossary can supply a meaning', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Check the <em>port</em>.</p>');
  const settings = await openSettings(extension, article);
  await settings.getByRole('button', { name: 'Add model' }).click();
  await saveModel(settings, notes);
  await allowModel(extension, settings, notes);
  const sent: string[][] = [];
  for (const model of [customModel, notes]) {
    extension.mockModel(model.baseUrl, async request => {
      const input = JSON.parse((await request.json()).messages[1].content);
      const { id, mode } = input;
      sent.push([request.url, request.headers.get('authorization')!]);
      return completion(JSON.stringify({ id, mode, text: '释义 ' + sent.length }));
    });
  }
  async function read(expected: number, term = '') {
    const dialog = await openSelection(extension, article, 'em');
    await expect(dialog.getByRole('status').filter({ hasText: '释义' })).toHaveText(
      term + 'In this sentence\n释义 ' + expected);
    await closeSelection(article);
    expect(sent).toHaveLength(expected);
    await settings.bringToFront();
  }
  await read(1);
  await settings.getByRole('link', { name: 'Glossary' }).click();
  await addTerm(settings, { source: 'port', translation: 'ポート', target: 'Japanese' });
  await read(1);
  await addTerm(settings, { source: 'port', translation: '本地接口' });
  const term = 'My term\n本地接口\n';
  await read(2, term);
  await settings.getByRole('link', { name: 'Advanced' }).click();
  await settings.getByRole('combobox', { name: 'Selection model' }).selectOption({ label: notes.name });
  await read(3, term);
  await settings.getByRole('link', { name: 'Models' }).click();
  await settings.getByRole('button', { name: 'Edit Notes' }).click();
  await saveModel(settings, { ...notes, name: 'Other' });
  await read(3, term);
  await saveModel(settings, { ...notes, name: 'Other', apiKey: 'synthetic-updated' });
  expect(sent).toHaveLength(3);
  await read(4, term);
  expect(sent).toEqual([
    [customModel.baseUrl + '/chat/completions', 'Bearer ' + customModel.apiKey],
    [customModel.baseUrl + '/chat/completions', 'Bearer ' + customModel.apiKey],
    [notes.baseUrl + '/chat/completions', 'Bearer ' + notes.apiKey],
    [notes.baseUrl + '/chat/completions', 'Bearer synthetic-updated'],
  ]);
});

test('D40 · Incognito lookups never read, refresh or overwrite regular meanings', async ({ extension }) => {
  await allowIncognito(extension);
  const html = '<p>Check the <em>port</em>.</p>';
  const article = await selectionArticle(extension, html);
  const settings = await openSettings(extension, article);
  let sent = 0;
  extension.mockModel(customModel.baseUrl, async request => {
    const { id, mode } = JSON.parse((await request.json()).messages[1].content);
    return completion(JSON.stringify({ id, mode, text: '释义 ' + ++sent }));
  });
  await expect(await openSelection(extension, article, 'em')).toContainText('释义 1');
  await closeSelection(article);
  await expect.poll(() => cacheEntries(settings)).toHaveLength(1);
  const initial = await cacheEntries(settings);
  extension.mockModel('https://reader.test', () => new Response(html, { headers: { 'Content-Type': 'text/html' } }));
  for (const expected of [2, 3]) {
    const url = 'https://reader.test/incognito' + expected;
    const opened = await settings.evaluate(url => chrome.windows.create({ url, incognito: true }), url);
    expect(opened?.incognito).toBe(true);
    const find = () => extension.context.pages().find(page => page.url() === url);
    await expect.poll(() => !!find()).toBe(true);
    const privatePage = find()!;
    await expect(await openSelection(extension, privatePage, 'em', true)).toContainText('释义 ' + expected);
    await closeSelection(privatePage);
    expect(await cacheEntries(settings)).toEqual(initial);
  }
  await expect(await openSelection(extension, article, 'em')).toContainText('释义 1');
  expect(sent).toBe(3);
});

test('D10 · a closed or superseded lookup cannot store a late meaning', async ({ extension }) => {
  const html = '<p><b>Check</b> the <em>port</em>.</p><p>Read this <i>manual</i>.</p>';
  const article = await selectionArticle(extension, html);
  const settings = await openSettings(extension, article);
  const gates: ReturnType<typeof Promise.withResolvers<void>>[] = [];
  let sent = 0;
  extension.mockModel(customModel.baseUrl, async request => {
    const { id, mode, text } = JSON.parse((await request.json()).messages[1].content);
    const index = sent++;
    await gates[index]?.promise;
    return completion(JSON.stringify({ id, mode, text: text + ' 释义 ' + (index + 1) }));
  });
  for (const action of ['close', 'edit', 'remove', 'select']) {
    const gate = Promise.withResolvers<void>();
    gates.push(gate);
    const dialog = await openSelection(extension, article, 'em');
    try {
      await expect.poll(() => sent).toBe(gates.length);
      if (action === 'close') await dialog.getByRole('button', { name: 'Close' }).click();
      if (action === 'edit') await article.locator('b').evaluate(node => { node.textContent = 'Use'; });
      if (action === 'remove') await article.locator('em').evaluate(node => node.remove());
      if (action === 'select') await article.locator('i').selectText();
      await expect(dialog).toHaveCount(0);
      if (action === 'select') await expect(await openSelection(extension, article, 'i')).toContainText('manual 释义 5');
    } finally {
      gate.resolve();
    }
    if (action === 'select') {
      await expect(dialog).toContainText('manual 释义 5');
      await closeSelection(article);
    }
    await article.evaluate(html => { document.body.innerHTML = html; }, html);
    await article.mouse.click(2, 2);
  }
  await expect(await openSelection(extension, article, 'em')).toContainText('port 释义 6');
  await closeSelection(article);
  await expect(await openSelection(extension, article, 'em')).toContainText('port 释义 6');
  expect(sent).toBe(6);
  const entries = await cacheEntries(settings);
  expect(entries).toHaveLength(2);
  expect(JSON.stringify(entries)).not.toMatch(/port 释义 [1-4]/);
});

test('D10 · a held cache hit cannot reopen a dismissed dialog or follow a changed selection', async ({ extension }) => {
  const html = '<p><b>Check</b> the <em>port</em>.</p><p>Read this <i>manual</i>.</p>';
  const article = await selectionArticle(extension, html);
  const settings = await openSettings(extension, article);
  let sent = 0;
  extension.mockModel(customModel.baseUrl, async request => {
    const { id, mode, text } = JSON.parse((await request.json()).messages[1].content);
    return completion(JSON.stringify({ id, mode, text: text + ' 释义 ' + ++sent }));
  });
  await expect(await openSelection(extension, article, 'em')).toContainText('port 释义 1');
  await closeSelection(article);
  await expect.poll(() => cacheEntries(settings)).toHaveLength(1);
  const stored = await cacheEntries(settings);
  const worker = extension.context.serviceWorkers().find(w => w.url().includes(extension.id))!;
  const gate = await worker.evaluateHandle(() => {
    const state = { hold: false, reading: false };
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (key) {
      const read = get.call(this, key);
      if (state.hold && this.transaction.db.name === 'translation-cache') {
        // Keep the real read transaction open until the selection is invalid.
        read.addEventListener('success', () => {
          const end = Date.now() + 10_000;
          state.reading = true;
          const keepOpen = () => {
            if (state.hold && Date.now() < end) this.count().onsuccess = keepOpen;
            else state.reading = false;
          };
          keepOpen();
        });
      }
      return read;
    };
    return state;
  });
  for (const action of ['close', 'edit', 'remove', 'select']) {
    await gate.evaluate(state => { state.hold = true; });
    const dialog = await openSelection(extension, article, 'em');
    try {
      await expect.poll(() => gate.evaluate(state => state.reading)).toBe(true);
      await expect(dialog).toContainText('Translating');
      if (action === 'close') await dialog.getByRole('button', { name: 'Close' }).click();
      if (action === 'edit') await article.locator('b').evaluate(node => { node.textContent = 'Use'; });
      if (action === 'remove') await article.locator('em').evaluate(node => node.remove());
      if (action === 'select') await article.locator('i').selectText();
      await expect(dialog).toHaveCount(0);
    } finally {
      await gate.evaluate(state => { state.hold = false; });
    }
    await expect.poll(() => gate.evaluate(state => state.reading)).toBe(false);
    expect(await cacheEntries(settings)).toEqual(stored);
    await expect(dialog).toHaveCount(0);
    if (action === 'select') break;
    await article.evaluate(html => { document.body.innerHTML = html; }, html);
    await article.mouse.click(2, 2);
  }
  await selectionButton(article).click();
  await expect(article.getByRole('dialog')).toContainText('manual 释义 2');
  expect(sent).toBe(2);
});

for (const field of ['main meaning', 'alternative', 'general meaning'] as const) {
  test(`D09/D41 · do not cache an operation identifier echoed in the ${field}`, async ({ extension }) => {
    const html = field === 'general meaning' ? '<p>Incomplete <em>port</em></p>' : '<p>Open the <em>port</em>.</p>';
    const article = await selectionArticle(extension, html);
    const settings = await openSettings(extension, article);
    const sent: string[] = [];
    extension.mockModel(customModel.baseUrl, async request => {
      const { id, mode, sentence } = await selectionRequest(request);
      expect(mode).toBe('word');
      expect(!!sentence).toBe(field !== 'general meaning');
      sent.push(id);
      const echo = '释义 ' + id;
      const result = field === 'alternative' ? { text: '端口', alternatives: [echo] } : { text: echo };
      return completion(JSON.stringify({ id, mode, ...result }));
    });
    for (let i = 0; i < 2; i++) {
      const dialog = await openSelection(extension, article, 'em');
      await expect(dialog).toContainText('释义 ');
      expect(sent).toHaveLength(i + 1);
      await expect(dialog).toContainText(sent[i]!);
      await closeSelection(article);
      expect(await cacheEntries(settings)).toHaveLength(0);
    }
  });
}
