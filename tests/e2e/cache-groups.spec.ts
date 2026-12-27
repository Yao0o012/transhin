import { expect, test } from './extension';
import { cacheEntries } from './cache';
import { mockTranslations, translationRequest } from './reading';
import { customModel } from './models';
import { selectionArticle } from './selection';

test.use({ loadAtStartup: true });

const port = ['Check the port.', 'It is open.', 'It is open.'];
const shop = ['Check the shop.', 'It is open.', 'It is open.'];
const section = (group: string[]) => '<section>' + group.map(text => '<p>' + text + '</p>').join('') + '</section>';

test('D05/D06 · accepted groups survive restart and only a changed section needs translation', async ({ extension }) => {
  const html = section(port) + section(shop);
  const article = await selectionArticle(extension, html);
  const received: string[][] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const { paragraphs } = await translationRequest(request);
    received.push(paragraphs.map(item => item.text));
    const translations = paragraphs.map(({ id }, index) => ({ id, text: '译' + received.length + '-' + index })).reverse();
    return Response.json({
      usage: { prompt_tokens: 120, completion_tokens: 30 },
      choices: [{ message: { content: JSON.stringify({ translations }) } }],
    });
  });
  const panel = await extension.openPopup(article);
  const ports = ['Check the port.译1-0', 'It is open.译1-1', 'It is open.译1-2'];
  const shops = ['Check the shop.译2-0', 'It is open.译2-1', 'It is open.译2-2'];
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await expect(article.locator('p')).toHaveText([...ports, ...shops]);
  expect(received).toEqual([port, shop]);
  await panel.getByRole('button', { name: 'Restore original' }).click();
  await expect(article.locator('p')).toHaveText([...port, ...shop]);
  await expect.poll(async () => (await cacheEntries(panel)).map(row => row.value.text).sort())
    .toEqual(['译1-0', '译1-1', '译1-2', '译2-0', '译2-1', '译2-2']);
  await panel.close();
  await extension.restart();
  const next = extension.context.pages()[0]!;
  await next.route('https://reader.test/**', route => route.fulfill({ contentType: 'text/html', body: html }));
  await next.goto('https://reader.test/reread');
  const reopened = await extension.openPopup(next);
  await reopened.getByRole('button', { name: 'Translate this page' }).click();
  await expect(next.locator('p')).toHaveText([...ports, ...shops]);
  expect(received).toEqual([port, shop]);
  const page = reopened.getByRole('region', { name: 'This page', exact: true });
  const today = reopened.getByRole('region', { name: 'Today', exact: true });
  await expect(page).toContainText('0 tokens');
  await expect(today).toContainText('300 tokens');
  await next.locator('section').first().evaluate(node => node.replaceWith(node.cloneNode(true)));
  await expect(next.locator('p')).toHaveText([...ports, ...shops]);
  await expect(reopened.getByText('6 completed')).toBeVisible();
  await reopened.getByRole('button', { name: 'Restore original' }).click();
  await next.locator('p').nth(4).evaluate(node => { node.textContent = 'It is shut.'; });
  await reopened.getByRole('button', { name: 'Translate this page' }).click();
  await expect(next.locator('p')).toHaveText([...ports, 'Check the shop.译3-0', 'It is shut.译3-1', 'It is open.译3-2']);
  expect(received).toEqual([port, shop, ['Check the shop.', 'It is shut.', 'It is open.']]);
  await expect(page).toContainText('150 tokens');
  await expect(today).toContainText('450 tokens');
  await expect(today).toContainText('Pages 2');
  await expect(today).toContainText('Paragraphs 18');
  await expect(today).toContainText('Cache hits 9 · Queries 18');
  await expect(page).toContainText('Paragraphs 12');
  await expect(page).toContainText('Cache hits 9 · Queries 12');
});

const trio = ['Follow the guide.', 'Start the program.', 'Read the output.'];

test('D10 · deliver cached neighbours before dispatch, then reuse the missing paragraph only as a singleton', async ({ extension }) => {
  const article = await selectionArticle(extension, section(trio));
  const sent: string[][] = [];
  const release = Promise.withResolvers<void>();
  mockTranslations(extension, async ({ paragraphs }) => {
    sent.push(paragraphs.map(p => p.text));
    if (sent.length === 1) return [
      { id: paragraphs[2]!.id, text: '甲组末段。' },
      { id: paragraphs[0]!.id, text: '甲组首段。' },
    ];
    await release.promise;
    return paragraphs.map(({ id }) => ({ id, text: '单段补发。' }));
  });
  const panel = await extension.openPopup(article);
  const start = panel.getByRole('button', { name: 'Translate this page' });
  const restore = panel.getByRole('button', { name: 'Restore original' });
  const page = panel.getByRole('region', { name: 'This page', exact: true });
  const first = 'Follow the guide.甲组首段。';
  const last = 'Read the output.甲组末段。';
  await start.click();
  await expect(article.locator('p')).toHaveText([first, 'Start the program.Translation failed. Retry', last]);
  await expect.poll(async () => (await cacheEntries(panel)).length).toBe(2);
  await expect(page).toContainText('Paragraphs 2');
  await expect(page).toContainText('Cache hits 0 · Queries 3');
  await restore.click();
  await start.click();
  await expect.poll(() => sent).toEqual([trio, ['Start the program.']]);
  await expect(article.locator('p')).toHaveText([first, 'Start the program.', last]);
  await expect(panel.getByText('1 pending')).toBeVisible();
  release.resolve();
  const complete = [first, 'Start the program.单段补发。', last];
  await expect(article.locator('p')).toHaveText(complete);
  await expect.poll(async () => (await cacheEntries(panel)).length).toBe(3);
  await expect(page).toContainText('Paragraphs 5');
  await expect(page).toContainText('Cache hits 2 · Queries 6');
  await restore.click();
  await start.click();
  await expect(article.locator('p')).toHaveText(complete);
  await expect(page).toContainText('Paragraphs 8');
  await expect(page).toContainText('Cache hits 5 · Queries 9');
  await restore.click();
  await article.locator('section').evaluate(node => { node.innerHTML = '<p>Start the program.</p>'; });
  await start.click();
  await expect(article.locator('p')).toHaveText('Start the program.单段补发。');
  expect(sent).toEqual([trio, ['Start the program.']]);
});

test('D10/D16 · a middle hit separates its neighbours and keeps the next context group intact', async ({ extension }) => {
  const article = await selectionArticle(extension, section([...trio, ...port]));
  const sent: string[][][] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    const groups: string[][] = [];
    for (const { group = 1, text } of paragraphs) (groups[group - 1] ??= []).push(text);
    sent.push(groups);
    return paragraphs.flatMap(({ id }, index) => sent.length === 1 && (index === 0 || index === 2)
      ? [] : [{ id, text: '译' + sent.length + '-' + index }]);
  });
  const panel = await extension.openPopup(article);
  const start = panel.getByRole('button', { name: 'Translate this page' });
  const restore = panel.getByRole('button', { name: 'Restore original' });
  await start.click();
  await expect(panel.getByText('4 completed')).toBeVisible();
  await expect(panel.getByText('2 failed')).toBeVisible();
  expect(sent).toEqual([[trio, port]]);
  await restore.click();
  const change = (text: string) => article.locator('p').nth(3).evaluate((node, text) => { node.textContent = text; }, text);
  await change('Check the shop.');
  await start.click();
  await expect(panel.getByText('6 completed')).toBeVisible();
  const expected = [[trio, port], [['Follow the guide.']], [['Read the output.'], shop]];
  expect(sent).toEqual(expected);
  const guide = ['Follow the guide.译2-0', 'Start the program.译1-1', 'Read the output.译3-0'];
  await expect(article.locator('p')).toHaveText([...guide, 'Check the shop.译3-1', 'It is open.译3-2', 'It is open.译3-3']);
  // Reuse the same partial group in this task next to a different cached group.
  await article.evaluate(html => document.body.insertAdjacentHTML('beforeend', html), section([...trio, ...port]));
  await expect(panel.getByText('12 completed')).toBeVisible();
  await expect(article.locator('section').last().locator('p')).toHaveText([
    ...guide, 'Check the port.译1-3', 'It is open.译1-4', 'It is open.译1-5',
  ]);
  expect(sent).toEqual(expected);
  await restore.click();
  await article.locator('section').last().evaluate(node => node.remove());
  await change('Check the port.');
  await start.click();
  await expect(article.locator('p')).toHaveText([...guide, 'Check the port.译1-3', 'It is open.译1-4', 'It is open.译1-5']);
  expect(sent).toEqual(expected);
});

test('D05/D16 · changing one group in a batch rechecks only the new group, once per slot', async ({ extension }) => {
  const article = await selectionArticle(extension, section([...trio, ...port]));
  const sent: string[][] = [];
  const release = Promise.withResolvers<void>();
  mockTranslations(extension, async ({ paragraphs }) => {
    sent.push(paragraphs.map(p => p.text));
    if (sent.length > 1) await release.promise;
    return paragraphs.map(({ id }, index) => ({ id, text: '译' + sent.length + '-' + index }));
  });
  const panel = await extension.openPopup(article);
  const start = panel.getByRole('button', { name: 'Translate this page' });
  await start.click();
  await expect(panel.getByText('6 completed')).toBeVisible();
  await expect.poll(async () => (await cacheEntries(panel)).length).toBe(6);
  await panel.getByRole('button', { name: 'Restore original' }).click();
  await article.locator('p').nth(3).evaluate(node => { node.textContent = 'Check the shop.'; });
  const worker = extension.context.serviceWorkers().find(w => w.url().includes(extension.id))!;
  const misses = await worker.evaluateHandle(() => {
    const missedKeys: IDBValidKey[] = [];
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (key) {
      const result = get.call(this, key);
      if (this.transaction.db.name === 'translation-cache' && typeof key === 'string') {
        result.addEventListener('success', () => { if (!result.result) missedKeys.push(key); });
      }
      return result;
    };
    return missedKeys;
  });
  await start.click();
  await expect.poll(() => sent).toEqual([[...trio, ...port], shop]);
  await expect(panel.getByText('3 completed')).toBeVisible();
  expect(await misses.evaluate(keys => [keys.length, new Set(keys).size])).toEqual([3, 3]);
  release.resolve();
  await expect(article.locator('p')).toHaveText([
    'Follow the guide.译1-0', 'Start the program.译1-1', 'Read the output.译1-2',
    'Check the shop.译2-0', 'It is open.译2-1', 'It is open.译2-2',
  ]);
});

test('D06 · a cached sentence keeps its meaning on redraw but loses it when moved to another section', async ({ extension }) => {
  const article = await selectionArticle(extension, section(['Check the port.', 'It is open.']));
  const sent: string[][] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    sent.push(paragraphs.map(item => item.text));
    const subject = paragraphs[0]!.text;
    const meaning = subject === 'Check the port.' ? '端口已开放。' : subject === 'Check the shop.' ? '商店在营业。' : '开放。';
    return paragraphs.map(({ id, text }) => ({ id, text: text === 'It is open.' ? meaning : '检查。' }));
  });
  const panel = await extension.openPopup(article);
  const start = panel.getByRole('button', { name: 'Translate this page' });
  const restore = panel.getByRole('button', { name: 'Restore original' });
  await start.click();
  const tail = article.locator('p').last();
  await expect(tail).toHaveText('It is open.端口已开放。');
  await restore.click();
  await start.click();
  await expect(tail).toHaveText('It is open.端口已开放。');
  await tail.evaluate(node => node.replaceWith(node.cloneNode(true)));
  await expect(panel.getByText('2 / 2')).toBeVisible();
  await expect(tail).toHaveText('It is open.端口已开放。');
  await tail.evaluate(node => {
    const next = document.createElement('section');
    next.innerHTML = '<p>Check the shop.</p>';
    document.body.append(next);
    next.append(node);
  });
  await expect(tail).toHaveText('It is open.商店在营业。');
  await expect(panel.getByText('1 skipped')).toBeVisible();
  expect(sent).toEqual([['Check the port.', 'It is open.'], ['Check the shop.', 'It is open.']]);
});

test('D10 · after the original disappears, only visible slots of an equivalent copy can confirm receipt', async ({ extension }) => {
  const html = section(trio);
  const article = await selectionArticle(extension, html + html);
  const sent: string[][] = [];
  const release = Promise.withResolvers<void>();
  mockTranslations(extension, async ({ paragraphs }) => {
    sent.push(paragraphs.map(p => p.text));
    await release.promise;
    return paragraphs.map(({ id }, index) => ({ id, text: '译' + sent.length + '-' + index }));
  });
  const panel = await extension.openPopup(article);
  const start = panel.getByRole('button', { name: 'Translate this page' });
  await start.click();
  await expect.poll(() => sent).toEqual([trio]);
  await article.evaluate(() => {
    document.querySelector('section')!.remove();
    document.querySelectorAll('p')[1]!.hidden = true;
  });
  await expect(panel.getByText('4 skipped')).toBeVisible();
  release.resolve();
  await expect(panel.getByText('2 completed')).toBeVisible();
  await expect.poll(async () => (await cacheEntries(panel)).map(row => row.value.text).sort()).toEqual(['译1-0', '译1-2']);
  const today = panel.getByRole('region', { name: 'Today', exact: true });
  await expect(today).toContainText('Paragraphs 2');
  await expect(today).toContainText('Cache hits 0 · Queries 3');
  await panel.getByRole('button', { name: 'Restore original' }).click();
  await article.locator('p').nth(1).evaluate(node => node.removeAttribute('hidden'));
  await start.click();
  await expect(article.locator('p')).toHaveText(['Follow the guide.译1-0', 'Start the program.译2-0', 'Read the output.译1-2']);
  expect(sent).toEqual([trio, ['Start the program.']]);
});

test('D06/D10 · manual retry bypasses a stored singleton and replaces only that singleton', async ({ extension }) => {
  const single = ['Start the program.'];
  const article = await selectionArticle(extension, section(single));
  const sent: string[][] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    sent.push(paragraphs.map(p => p.text));
    return paragraphs.flatMap(({ id }, index) => sent.length === 2 && index === 1
      ? [] : [{ id, text: '译' + sent.length + '-' + index }]);
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await expect(article.locator('p')).toHaveText('Start the program.译1-0');
  await panel.getByRole('button', { name: 'Restore original' }).click();
  const replace = (texts: string[]) => article.evaluate(html => { document.body.innerHTML = html; }, section(texts));
  await replace(trio);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await expect(article.locator('p')).toHaveText([
    'Follow the guide.译2-0', 'Start the program.Translation failed. Retry', 'Read the output.译2-2',
  ]);
  await panel.close();
  await article.getByRole('button', { name: 'Retry' }).click();
  await expect(article.locator('p').nth(1)).toHaveText('Start the program.译3-0');
  const next = await extension.openPopup(article);
  await expect.poll(async () => (await cacheEntries(next)).map(row => row.value.text).sort())
    .toEqual(['译2-0', '译2-2', '译3-0']);
  await next.getByRole('button', { name: 'Restore original' }).click();
  await replace(single);
  await next.getByRole('button', { name: 'Translate this page' }).click();
  await expect(article.locator('p')).toHaveText('Start the program.译3-0');
  expect(sent).toEqual([single, trio, single]);
});

test('D06/D10 · a reordered group and a new origin miss, and a cancelled reply cannot populate the new origin', async ({ extension }) => {
  const article = await selectionArticle(extension, section(trio));
  const sent: string[][] = [];
  const release = Promise.withResolvers<void>();
  let pending: AbortSignal | undefined;
  mockTranslations(extension, async ({ paragraphs }, request) => {
    const attempt = sent.push(paragraphs.map(p => p.text));
    if (attempt === 3) {
      pending = request.signal;
      await release.promise;
    }
    return paragraphs.map(({ id }, i) => ({ id, text: '译' + attempt + '-' + i }));
  });
  const panel = await extension.openPopup(article);
  const start = panel.getByRole('button', { name: 'Translate this page' });
  await start.click();
  await expect(panel.getByText('3 completed')).toBeVisible();
  await panel.getByRole('button', { name: 'Restore original' }).click();
  const reversed = trio.toReversed();
  await article.evaluate(html => { document.body.innerHTML = html; }, section(reversed));
  await start.click();
  await expect(article.locator('p')).toHaveText(['Read the output.译2-0', 'Start the program.译2-1', 'Follow the guide.译2-2']);
  await expect.poll(async () => (await cacheEntries(panel)).length).toBe(6);
  await panel.close();
  const url = 'https://book.test/guide';
  await article.route(url, route => route.fulfill({ contentType: 'text/html', body: section(trio) }));
  await article.goto(url);
  const other = await extension.openPopup(article);
  const translate = other.getByRole('button', { name: 'Translate this page' });
  await translate.click();
  await expect.poll(() => sent).toEqual([trio, reversed, trio]);
  await other.getByRole('button', { name: 'Cancel' }).click();
  await expect.poll(() => pending?.aborted).toBe(true);
  release.resolve();
  await expect(other.getByRole('heading', { name: 'Cancelled' })).toBeVisible();
  await expect(article.locator('p')).toHaveText(trio);
  await other.getByRole('button', { name: 'Restore original' }).click();
  await translate.click();
  await expect(article.locator('p')).toHaveText(['Follow the guide.译4-0', 'Start the program.译4-1', 'Read the output.译4-2']);
  expect(sent).toEqual([trio, reversed, trio, trio]);
  await expect.poll(async () => (await cacheEntries(other)).map(row => row.value.text).sort())
    .toEqual(['译1-0', '译1-1', '译1-2', '译2-0', '译2-1', '译2-2', '译4-0', '译4-1', '译4-2']);
});
