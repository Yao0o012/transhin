import { cacheEntries } from './cache';
import { expect, test } from './extension';
import { customModel } from './models';
import { openArticle, translated, translationRequest } from './reading';

const texts = ['Check the port.', 'It is open.', 'It is open.'];
const passage = texts.map(text => `<p>${text}</p>`).join('');

test('D24/D25 · replacing the only sender during network backoff preserves its deadline and two remaining attempts', async ({ extension }) => {
  const article = await openArticle(extension, `<article id="sender">${passage}</article>`);
  const sent: { time: number; texts: string[]; ids: string[] }[] = [];
  let manual = false;
  extension.mockModel(customModel.baseUrl, async request => {
    const { paragraphs } = await translationRequest(request);
    sent.push({ time: Date.now(), texts: paragraphs.map(item => item.text), ids: paragraphs.map(item => item.id) });
    if (manual) return translated(paragraphs.map(({ id }) => ({ id, text: '已开放。' })));
    return new Response(null, { status: 503, headers: sent.length === 1 ? { 'Retry-After': '3' } : {} });
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(panel.getByText('Waiting to retry')).toBeVisible();
  await article.evaluate(html => {
    document.querySelector('article')!.remove();
    document.body.insertAdjacentHTML('afterbegin', `<article id="copy">${html}</article>`);
  }, passage);
  await expect(panel.getByText('3 skipped')).toBeVisible();
  await expect(panel.getByText('3 pending')).toBeVisible();
  await expect(panel.getByText('3 failed')).toBeVisible({ timeout: 8000 });
  expect(sent.map(item => item.texts)).toEqual([texts, texts, texts]);
  expect(sent[1]!.time - sent[0]!.time).toBeGreaterThanOrEqual(3000);
  expect(sent[2]!.time - sent[1]!.time).toBeGreaterThanOrEqual(1000);

  await article.locator('#copy').evaluate(node => { node.replaceWith(node.cloneNode(true)); });
  const paragraphs = article.locator('p');
  const failed = texts.map(text => text + 'Translation failed. Retry');
  await expect(paragraphs).toHaveText(failed);
  await panel.close();
  manual = true;
  await paragraphs.nth(1).getByRole('button', { name: 'Retry' }).click();
  failed[1] = texts[1] + '已开放。';
  await expect(paragraphs).toHaveText(failed);
  expect(sent.map(item => item.texts)).toEqual([texts, texts, texts, [texts[1]]]);
  expect(new Set(sent.flatMap(item => item.ids)).size).toBe(10);
  const reopened = await extension.openPopup(article);
  await expect(reopened.getByText('1 completed')).toBeVisible();
  await expect(reopened.getByText('2 failed')).toBeVisible();
  await expect(reopened.getByText('6 / 6')).toBeVisible();
  const today = reopened.getByRole('region', { name: 'Today', exact: true });
  await expect(today).toContainText('Paragraphs 1');
  // Chrome may fail a fetch before the mock server sees it. Each handoff
  // counts as an attempt, even when no response reaches the reader.
  const attempts = extension.requests.filter(item => item.startsWith('POST '));
  expect(attempts.length).toBeGreaterThanOrEqual(4);
  await expect(today).toContainText('Model requests ' + attempts.length);
  await expect(today).toContainText('Cache hits 0 · Queries 3');
});

test('D24 · a hidden sender rejoining the final attempt in flight must not start fresh requests', async ({ extension }) => {
  const article = await openArticle(extension, `<article id="sender">${passage}</article><article>${passage}</article>`);
  const sent: string[][] = [];
  const first = Promise.withResolvers<void>();
  const last = Promise.withResolvers<void>();
  extension.mockModel(customModel.baseUrl, async request => {
    const { paragraphs } = await translationRequest(request);
    sent.push(paragraphs.map(item => item.text));
    if (sent.length === 1) await first.promise;
    if (sent.length === 3) await last.promise;
    return new Response(null, { status: 503 });
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect.poll(() => sent).toEqual([texts]);
  const sender = article.locator('#sender');
  await sender.evaluate(node => node.setAttribute('hidden', ''));
  await expect(panel.getByText('3 skipped')).toBeVisible();
  first.resolve();
  await expect.poll(() => sent).toEqual([texts, texts, texts]);
  await sender.evaluate(node => node.removeAttribute('hidden'));
  await expect(panel.getByText('6 pending')).toBeVisible();
  last.resolve();
  await expect(panel.getByText('6 failed')).toBeVisible();
  await expect(panel.getByText('6 / 6')).toBeVisible();
  await expect(article.locator('p')).toHaveText([...texts, ...texts].map(text => text + 'Translation failed. Retry'));
  expect(sent).toEqual([texts, texts, texts]);
});

test('D24 · a sender revealed during the second backoff inherits its copy’s longer wait', async ({ extension }) => {
  const article = await openArticle(extension, `<article id="sender">${passage}</article><article>${passage}</article>`);
  const sent: { time: number; texts: string[] }[] = [];
  const first = Promise.withResolvers<void>();
  extension.mockModel(customModel.baseUrl, async request => {
    const { paragraphs } = await translationRequest(request);
    sent.push({ time: Date.now(), texts: paragraphs.map(item => item.text) });
    if (sent.length === 1) {
      await first.promise;
      return new Response(null, { status: 503 });
    }
    if (sent.length === 2) return new Response(null, { status: 503, headers: { 'Retry-After': '3' } });
    return translated(paragraphs.map(({ id }, i) => ({ id, text: '译' + i })));
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect.poll(() => sent.length).toBe(1);
  const sender = article.locator('#sender');
  await sender.evaluate(node => node.setAttribute('hidden', ''));
  await expect(panel.getByText('3 skipped')).toBeVisible();
  first.resolve();
  await expect.poll(() => sent.length).toBe(2);
  await expect(panel.getByText('Waiting to retry')).toBeVisible();
  await sender.evaluate(node => node.removeAttribute('hidden'));
  await expect(panel.getByText('6 pending')).toBeVisible();
  await expect(panel.getByText('6 completed')).toBeVisible();
  expect(sent.map(item => item.texts)).toEqual([texts, texts, texts]);
  expect(sent[2]!.time - sent[1]!.time).toBeGreaterThanOrEqual(3000);
  const rendered = texts.map((text, i) => text + '译' + i);
  await expect(article.locator('p')).toHaveText([...rendered, ...rendered]);
});

test('D06 · an in-flight paragraph moved after a sibling heading takes only the new context', async ({ extension }) => {
  const article = await openArticle(extension, '<p>Check the port.</p><p>It is open.</p>');
  const sent: string[][] = [];
  const held = Promise.withResolvers<void>();
  extension.mockModel(customModel.baseUrl, async request => {
    const { paragraphs } = await translationRequest(request);
    sent.push(paragraphs.map(item => item.text));
    const subject = paragraphs[0]!.text;
    if (subject === 'Check the port.') await held.promise;
    return translated(paragraphs.map(({ id, text }) => ({
      id, text: text === 'It is open.' ? (subject === 'Check the shop.' ? '商店在营业。' : '端口已开放。') : '译' + text,
    })));
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect.poll(() => sent).toEqual([['Check the port.', 'It is open.']]);
  await article.evaluate(() => {
    const statement = document.querySelectorAll('p')[1]!;
    document.body.insertAdjacentHTML('beforeend', '<h2>Business.</h2><p>Check the shop.</p>');
    document.body.append(statement);
  });
  held.resolve();
  await expect(article.locator('p').last()).toHaveText('It is open.商店在营业。');
  await expect(panel.getByText('1 skipped')).toBeVisible();
  await expect(panel.getByText('4 completed')).toBeVisible();
  expect(sent).toEqual([['Check the port.', 'It is open.'], ['Business.'], ['Check the shop.', 'It is open.']]);
});

test('D06/D24/D29 · a viewport change can bring a queued copy into the same context as another in-flight batch', async ({ extension }) => {
  const port = (id: string) => `<article id="${id}">${passage.replace('port', `<a href="/${id}">port</a>`)}</article>`;
  const shop = ['Check the shop.', ...texts.slice(1)];
  const article = await openArticle(extension, `<style>p,h2{height:36px;margin:0}#later{position:absolute;top:calc(100vh - 12px)}</style>
    ${port('sender')}${port('copy')}<article>${passage.replace('port', 'shop')}</article><h2>Held.</h2>
    <main id="later">${port('later-copy')}<h2>Marker.</h2></main>`);
  const sent: string[][] = [];
  const ports = Promise.withResolvers<void>();
  const shops = Promise.withResolvers<void>();
  const heading = Promise.withResolvers<void>();
  extension.mockModel(customModel.baseUrl, async request => {
    const { paragraphs } = await translationRequest(request);
    sent.push(paragraphs.map(item => item.text));
    const subject = paragraphs[0]!.text;
    if (subject === 'Check the port.') await ports.promise;
    if (subject === 'Check the shop.') await shops.promise;
    if (subject === 'Held.') await heading.promise;
    const values = subject === 'Check the port.' ? ['检查端口。', '端口已开放。', '端口仍开放。']
      : subject === 'Check the shop.' ? ['查看商店。', '商店在营业。', '商店仍在营业。'] : ['标题。'];
    return translated(paragraphs.map((item, index) => {
      const { id, formats } = item as typeof item & { formats?: { id: string }[] };
      return { id, text: values[index]!, formats: formats?.map(({ id }) => ({ id, start: 2, end: 4 })) };
    }).reverse());
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect.poll(() => sent).toEqual([texts, shop, ['Held.']]);
  await article.evaluate(() => {
    document.getElementById('sender')!.remove();
    document.getElementById('later')!.scrollIntoView();
  });
  await expect(panel.getByText('3 skipped')).toBeVisible();
  shops.resolve();
  await expect.poll(() => sent.length).toBe(4);
  expect(sent.at(-1)).toEqual(['Marker.']);
  ports.resolve();
  heading.resolve();
  await expect(panel.getByText('11 completed')).toBeVisible();
  await article.evaluate(html => document.body.insertAdjacentHTML('afterbegin', html), port('completed-copy'));
  await expect(panel.getByText('14 completed')).toBeVisible();
  await expect(panel.getByText('17 / 17')).toBeVisible();
  const output = ['Check the port.检查端口。', 'It is open.端口已开放。', 'It is open.端口仍开放。'];
  await expect(article.locator('p')).toHaveText([
    ...output, ...output, 'Check the shop.查看商店。', 'It is open.商店在营业。', 'It is open.商店仍在营业。', ...output,
  ]);
  for (const id of ['copy', 'later-copy', 'completed-copy']) {
    await expect(article.locator('#' + id).getByRole('link', { name: '端口' })).toHaveAttribute('href', 'https://reader.test/' + id);
  }
  expect(sent).toEqual([texts, shop, ['Held.'], ['Marker.']]);
});

test('D24 · a new copy after an unreceived final response cannot replay the response or buy a fourth attempt', async ({ extension }) => {
  const article = await openArticle(extension, `<article id="sender">${passage}</article>`);
  const sent: string[][] = [];
  const final = Promise.withResolvers<void>();
  extension.mockModel(customModel.baseUrl, async request => {
    const { paragraphs } = await translationRequest(request);
    sent.push(paragraphs.map(item => item.text));
    if (sent.length < 3) return new Response(null, { status: 503 });
    await final.promise;
    return translated(paragraphs.map(({ id }) => ({ id, text: '无人接收。' })));
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect.poll(() => sent).toEqual([texts, texts, texts]);
  await article.locator('article').evaluate(node => node.setAttribute('hidden', ''));
  await expect(panel.getByText('3 skipped')).toBeVisible();
  final.resolve();
  const pageUsage = panel.getByRole('region', { name: 'This page', exact: true });
  await expect(pageUsage).toContainText('Model requests 3');
  await expect(pageUsage).toContainText('Reserved 0');
  await article.evaluate(html => document.body.insertAdjacentHTML('beforeend', html), `<article id="copy">${passage}</article>`);
  await expect(panel.getByText('6 / 6')).toBeVisible();
  expect(sent).toEqual([texts, texts, texts]);
  await expect(article.locator('#copy p')).toHaveText(texts.map(text => text + 'Translation failed. Retry'));
  await expect(article.locator('#sender p')).toHaveText(texts);
  expect(await cacheEntries(panel)).toHaveLength(0);
});
