import { expect, test } from './extension';
import { customModel } from './models';
import { serial, mockTranslations, openArticle, translated, translationRequest, type Paragraph } from './reading';

type Linked = Paragraph & { formats?: { id: string; kind: string; start: number; end: number }[] };

const connection = ['Check the port.', 'It is open.', 'It is open.'];
const business = ['Check the shop.', 'It is open.', 'It is open.'];
const port = (target: string) =>
  `<p>Check the <a href="/${target}">port</a>.</p><p>It is open.</p><p>It is open.</p>`;

function contextual(paragraphs: Linked[]) {
  const source = paragraphs.map(p => p.text).join('\n');
  const values = source === connection.join('\n') ? ['检查端口。', '端口已开放。', '端口仍开放。']
    : source === business.join('\n') ? ['查看商店。', '商店在营业。', '商店仍在营业。'] : [];
  return paragraphs.map(({ id, formats }, i) => ({
    id, text: values[i] ?? '缺少语境', formats: formats?.map(({ id }) => ({ id, start: 2, end: 4 })),
  })).reverse();
}

test('C23 · a paused discussion shares in-flight context by group and position, keeping each local link', async ({ extension }) => {
  const shop = business.map(text => `<p>${text}</p>`).join('');
  const html = `<article id="one">${port('first')}</article>
    <article id="shop">${shop}</article><article id="two">${port('second')}</article>`;
  const article = await serial.openArticle(extension, html);
  const sent: string[][] = [];
  const held = Promise.withResolvers<void>();
  serial.mockTranslations(extension, async ({ paragraphs }, request) => {
    sent.push(paragraphs.map(p => p.text));
    expect(await request.text()).not.toMatch(/\/first|\/second|reader\.test/);
    await held.promise;
    return contextual(paragraphs);
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect.poll(() => sent).toEqual([connection]);
  await expect(panel.getByText('9 pending')).toBeVisible();
  await panel.getByRole('button', { name: 'Pause' }).click();
  await expect(panel.getByRole('heading', { name: 'Paused' })).toBeVisible();
  await article.locator('body').evaluate((node, html) => { node.innerHTML = html; }, html);
  held.resolve();
  await expect(panel.getByText('6 completed')).toBeVisible();
  await expect(panel.getByText('3 pending')).toBeVisible();
  const ports = ['Check the port.检查端口。', 'It is open.端口已开放。', 'It is open.端口仍开放。'];
  const paragraphs = article.locator('p');
  await expect(paragraphs).toHaveText([...ports, ...business, ...ports]);
  const links = article.getByRole('link', { name: '端口' });
  await expect(links).toHaveCount(2);
  await expect(links.first()).toHaveAttribute('href', 'https://reader.test/first');
  await expect(links.last()).toHaveAttribute('href', 'https://reader.test/second');
  expect(sent).toEqual([connection]);

  await panel.getByRole('button', { name: 'Resume' }).click();
  await expect(panel.getByText('9 completed')).toBeVisible();
  const shops = ['Check the shop.查看商店。', 'It is open.商店在营业。', 'It is open.商店仍在营业。'];
  await article.locator('body').evaluate((node, html) => { node.innerHTML = html; }, html);
  await expect(paragraphs).toHaveText([...ports, ...shops, ...ports]);
  await expect(panel.getByText('9 / 9')).toBeVisible();
  expect(sent).toEqual([connection, business]);
  await panel.getByRole('button', { name: 'Restore original' }).click();
  await expect(paragraphs).toHaveText([...connection, ...business, ...connection]);
  await expect(links).toHaveCount(0);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await expect(panel.getByText('9 completed')).toBeVisible();
  await expect(paragraphs).toHaveText([...ports, ...shops, ...ports]);
  // The shop group is plain text. Its earlier, accepted context is a cache hit.
  expect(sent).toEqual([connection, business, connection]);
  await expect(links).toHaveCount(2);
  await expect(links.first()).toHaveAttribute('href', 'https://reader.test/first');
  await expect(links.last()).toHaveAttribute('href', 'https://reader.test/second');
});

test('C22/C23 · delayed copies can receive the original response after the sender disappears', async ({ extension }) => {
  const article = await openArticle(extension, `<article id="source">${port('first')}</article>`);
  const sent: string[][] = [];
  const held = Promise.withResolvers<void>();
  mockTranslations(extension, async ({ paragraphs }) => {
    sent.push(paragraphs.map(p => p.text));
    await held.promise;
    return contextual(paragraphs);
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect.poll(() => sent).toEqual([connection]);
  await article.evaluate(html => {
    document.querySelector('article')!.hidden = true;
    document.body.insertAdjacentHTML('beforeend', html);
  }, `<article id="copy">${port('second')}</article>`);
  await expect(panel.getByText('3 / 6')).toBeVisible();
  await panel.getByRole('button', { name: 'Pause' }).click();
  await expect(panel.getByRole('heading', { name: 'Paused' })).toBeVisible();
  held.resolve();
  const ports = ['Check the port.检查端口。', 'It is open.端口已开放。', 'It is open.端口仍开放。'];
  await expect(panel.getByText('3 completed')).toBeVisible();
  await expect(panel.getByText('3 skipped')).toBeVisible();
  await expect(article.locator('p')).toHaveText([...connection, ...ports]);
  await expect(article.getByRole('link', { name: '端口' })).toHaveAttribute('href', 'https://reader.test/second');
  await article.locator('#source').evaluate(node => node.removeAttribute('hidden'));
  await panel.getByRole('button', { name: 'Resume' }).click();
  await expect(panel.getByText('6 completed')).toBeVisible();
  await expect(panel.getByText('6 / 6')).toBeVisible();
  await expect(article.locator('p')).toHaveText([...ports, ...ports]);
  await expect(article.getByRole('link', { name: '端口' }).first()).toHaveAttribute('href', 'https://reader.test/first');
  expect(sent).toEqual([connection]);
  await panel.getByRole('button', { name: 'Restore original' }).click();
  await expect(article.locator('p')).toHaveText([...connection, ...connection]);
});

test('C23 · rebuilding anonymous articles after adding or removing an earlier discussion keeps repeated sentences in place', async ({ extension }) => {
  const shop = `<article>${business.map(text => `<p>${text}</p>`).join('')}</article>`;
  const both = `<article>${port('first')}</article>${shop}`;
  const article = await openArticle(extension, both);
  const sent: string[][] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    sent.push(paragraphs.map(p => p.text));
    return contextual(paragraphs);
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(panel.getByText('6 completed')).toBeVisible();
  const redraw = (html: string) => article.locator('body').evaluate((body, html) => { body.innerHTML = html; }, html);
  const shops = ['Check the shop.查看商店。', 'It is open.商店在营业。', 'It is open.商店仍在营业。'];
  const ports = ['Check the port.检查端口。', 'It is open.端口已开放。', 'It is open.端口仍开放。'];
  await redraw(shop);
  await expect(panel.getByText('3 skipped')).toBeVisible();
  await expect(article.locator('p')).toHaveText(shops);
  await redraw(both);
  await expect(panel.getByText('6 completed')).toBeVisible();
  await expect(panel.getByText('6 / 6')).toBeVisible();
  await expect(article.locator('p')).toHaveText([...ports, ...shops]);
  expect(sent).toEqual([connection, business]);
  await panel.getByRole('button', { name: 'Restore original' }).click();
  await expect(article.locator('p')).toHaveText([...connection, ...business]);
});

test('C23 · offscreen copies share a full input while changed commands and formats stay independent', async ({ extension }) => {
  const command = (literal: string, last = 'now') =>
    `<article><p>Run <code>${literal}</code> ${last}.</p><p>It is open.</p></article>`;
  const first = command('tcp');
  const article = await serial.openArticle(extension, first + command('udp') + command('tcp', '<strong>now</strong>')
    + `<main style="margin-top:400vh">${first}</main>`);
  const held = Promise.withResolvers<void>();
  const sent: string[][] = [];
  serial.mockTranslations(extension, async ({ paragraphs }) => {
    sent.push(paragraphs.map(p => p.text));
    await held.promise;
    return paragraphs.map(({ id, text }) => ({ id, text: '译' + sent.length + ' ' + text }));
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  const input = ['Run [[CODE_0]] now.', 'It is open.'];
  await expect.poll(() => sent).toEqual([input]);
  await panel.getByRole('button', { name: 'Pause' }).click();
  await expect(panel.getByRole('heading', { name: 'Paused' })).toBeVisible();
  await article.locator('main').evaluate((node, html) => { node.innerHTML = html; }, first);
  held.resolve();
  await expect(panel.getByText('4 completed')).toBeVisible();
  await expect(panel.getByText('4 pending')).toBeVisible();
  await panel.getByRole('button', { name: 'Resume' }).click();
  await expect(panel.getByText('8 completed')).toBeVisible();
  await article.locator('main').evaluate((node, html) => node.insertAdjacentHTML('beforeend', html), first);
  await expect(panel.getByText('10 completed')).toBeVisible();
  const tcp = ['Run tcp now.译1 Run tcp now.', 'It is open.译1 It is open.'];
  await expect(article.locator('p')).toHaveText([
    ...tcp, 'Run udp now.译2 Run udp now.', 'It is open.译2 It is open.',
    'Run tcp now.译3 Run tcp now.', 'It is open.译3 It is open.', ...tcp, ...tcp,
  ]);
  expect(sent).toEqual([input, input, input]);
  await panel.getByRole('button', { name: 'Restore original' }).click();
  await expect(article.locator('code')).toHaveText(['tcp', 'udp', 'tcp', 'tcp', 'tcp']);
  await expect(article.locator('strong')).toHaveText('now');
});

test('C23 · losing the sender and rebuilding its recipient cannot replenish a shared retry budget', async ({ extension }) => {
  const source = '<p>Review this change.</p>';
  const article = await openArticle(extension, `<article id="original">${source}</article><article id="copy">${source}</article>`);
  const held = Promise.withResolvers<void>();
  const sent: string[][] = [];
  let manual = false;
  extension.mockModel(customModel.baseUrl, async request => {
    const { paragraphs } = await translationRequest(request);
    sent.push(paragraphs.map(p => p.text));
    await held.promise;
    if (manual) return translated(paragraphs.map(({ id }) => ({ id, text: '检查此更改。' })));
    return new Response(null, { status: 503 });
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect.poll(() => sent.length).toBe(1);
  await article.locator('#original').evaluate(node => node.setAttribute('hidden', ''));
  await expect(panel.getByText('1 skipped')).toBeVisible();
  held.resolve();
  const copy = article.locator('#copy');
  const rebuild = () => copy.evaluate((node, html) => { node.innerHTML = html; }, source);
  await expect.poll(() => sent.length).toBe(2);
  await rebuild();
  await expect(panel.getByText('1 failed')).toBeVisible();
  await rebuild();
  await expect(copy.getByRole('button', { name: 'Retry' })).toBeVisible();
  await article.locator('#original').evaluate(node => node.removeAttribute('hidden'));
  await expect(panel.getByText('2 failed')).toBeVisible();
  await expect(panel.getByText('2 / 2')).toBeVisible();
  const input = ['Review this change.'];
  expect(sent).toEqual([input, input, input]);
  await panel.close();
  manual = true;
  await copy.getByRole('button', { name: 'Retry' }).click();
  await expect(copy).toHaveText('Review this change.检查此更改。');
  await expect(article.locator('#original').getByRole('button', { name: 'Retry' })).toBeVisible();
  expect(sent).toEqual([input, input, input, input]);
});

test('C22/C23 · a discussion returning after a blank redraw keeps its own context and original count', async ({ extension }) => {
  const shop = `<article>${business.map(text => `<p>${text}</p>`).join('')}</article>`;
  const article = await openArticle(extension, `<article>${port('first')}</article>${shop}`);
  const sent: string[][] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    sent.push(paragraphs.map(p => p.text));
    return contextual(paragraphs);
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(panel.getByText('6 completed')).toBeVisible();
  await article.locator('body').evaluate(body => body.replaceChildren());
  await expect(panel.getByText('6 skipped')).toBeVisible();
  await article.locator('body').evaluate((body, html) => { body.innerHTML = html; }, shop);
  await expect(panel.getByText('3 completed')).toBeVisible();
  await expect(panel.getByText('3 skipped')).toBeVisible();
  await expect(panel.getByText('6 / 6')).toBeVisible();
  await expect(article.locator('p')).toHaveText([
    'Check the shop.查看商店。', 'It is open.商店在营业。', 'It is open.商店仍在营业。',
  ]);
  expect(sent).toEqual([connection, business]);
});

test('C22/C23 · a silently hidden lead cannot supply context when a queued copy joins a request', async ({ extension }) => {
  const article = await serial.openArticle(extension, `<style></style><h1>Heading.</h1><article>${port('a')}</article>
    <article id="other">${port('b')}</article>`);
  const sent: string[][] = [];
  const held = Promise.withResolvers<void>();
  serial.mockTranslations(extension, async ({ paragraphs }) => {
    sent.push(paragraphs.map(p => p.text));
    await held.promise;
    return contextual(paragraphs);
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect.poll(() => sent).toEqual([['Heading.']]);
  await article.evaluate(() => document.querySelector('style')!.sheet!.insertRule('#other p:first-child { visibility:hidden }'));
  held.resolve();
  await expect(panel.getByText('6 completed')).toBeVisible();
  await expect(panel.getByText('1 skipped')).toBeVisible();
  await expect(article.locator('#other p')).toHaveText([
    'Check the port.', 'It is open.缺少语境', 'It is open.缺少语境',
  ]);
  expect(sent).toEqual([['Heading.'], connection, ['It is open.', 'It is open.']]);
});

test('C22/C23 · a singleton hidden before its reply arrives cannot reuse an unaccepted translation', async ({ extension }) => {
  const article = await serial.openArticle(extension, '<p>Photo.</p>');
  const held = Promise.withResolvers<void>();
  const sent: string[][] = [];
  serial.mockTranslations(extension, async ({ paragraphs }) => {
    sent.push(paragraphs.map(p => p.text));
    await held.promise;
    return paragraphs.map(({ id, text }) => ({ id, text: '译' + sent.length + text }));
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect.poll(() => sent).toEqual([['Photo.']]);
  const photo = article.locator('p');
  await photo.evaluate(node => node.setAttribute('hidden', ''));
  await expect(panel.getByText('1 skipped')).toBeVisible();
  held.resolve();
  // Completion of the next standalone request proves the late response has settled.
  await article.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<h2>Heading.</h2>'));
  await expect(panel.getByText('1 completed')).toBeVisible();
  await expect(photo).toHaveText('Photo.');
  await photo.evaluate(node => node.removeAttribute('hidden'));
  await expect(panel.getByText('2 completed')).toBeVisible();
  await expect(panel.getByText('2 / 2')).toBeVisible();
  expect(sent).toEqual([['Photo.'], ['Heading.'], ['Photo.']]);
  await expect(photo).toHaveText('Photo.译3Photo.');
});

test('C22/C23 · an equivalent group reuses only accepted slots and sends its missing middle alone', async ({ extension }) => {
  const html = '<article><p>First.</p><p>Middle.</p><p>Last.</p></article>';
  const article = await openArticle(extension, html);
  const held = Promise.withResolvers<void>();
  const sent: string[][] = [];
  mockTranslations(extension, async ({ paragraphs }) => {
    sent.push(paragraphs.map(p => p.text));
    await held.promise;
    return paragraphs.map(({ id, text }) => ({ id, text: '译' + sent.length + text }));
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  const original = ['First.', 'Middle.', 'Last.'];
  await expect.poll(() => sent).toEqual([original]);
  await article.locator('p').nth(1).evaluate(node => node.setAttribute('hidden', ''));
  await expect(panel.getByText('1 skipped')).toBeVisible();
  held.resolve();
  await expect(panel.getByText('2 completed')).toBeVisible();
  await article.evaluate(html => document.body.insertAdjacentHTML('beforeend', html), html);
  await expect(panel.getByText('5 completed')).toBeVisible();
  expect(sent).toEqual([original, ['Middle.']]);
  await expect(article.locator('article').last().locator('p')).toHaveText([
    'First.译1First.', 'Middle.译2Middle.', 'Last.译1Last.',
  ]);
});

test('C22/C23 · removing a section during same-parent redraw keeps repeated sentences with their own group', async ({ extension }) => {
  const first = '<p>Check port.</p><p>It is open.</p>';
  const second = '<h2>Business.</h2><p>Check shop.</p><p>It is open.</p>';
  const article = await openArticle(extension, first + second);
  const sent: string[][] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    sent.push(paragraphs.map(p => p.text));
    const meaning = paragraphs[0]!.text === 'Check port.' ? '端口已开放' : '商店在营业';
    return paragraphs.map(({ id, text }) => ({ id, text: text === 'It is open.' ? meaning : '译' + text }));
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(panel.getByText('5 completed')).toBeVisible();
  const statements = article.locator('p').filter({ hasText: 'It is open.' });
  const original = ['It is open.端口已开放', 'It is open.商店在营业'];
  await expect(statements).toHaveText(original);
  const redraw = (html: string) => article.locator('body').evaluate((body, html) => { body.innerHTML = html; }, html);
  await redraw(second);
  await expect(panel.getByText('2 skipped')).toBeVisible();
  await expect(statements).toHaveText([original[1]!]);
  await redraw(first + second);
  await expect(panel.getByText('5 completed')).toBeVisible();
  await expect(panel.getByText('5 / 5')).toBeVisible();
  await expect(statements).toHaveText(original);
  expect(sent).toEqual([['Check port.', 'It is open.'], ['Business.'], ['Check shop.', 'It is open.']]);
});

test('C23 · new headings on both sides of a redrawn section retain every unchanged position', async ({ extension }) => {
  const base = '<h2>Title.</h2><p>One.</p><p>Two.</p>';
  const article = await openArticle(extension, base);
  const sent: string[][] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    sent.push(paragraphs.map(item => item.text));
    return paragraphs.map(({ id, text }) => ({ id, text: '译' + sent.length + text }));
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(panel.getByText('3 completed')).toBeVisible();
  await article.locator('body').evaluate((body, html) => {
    body.innerHTML = '<h1>New.</h1>' + html + '<h2>End.</h2>';
  }, base);
  await expect(panel.getByText('5 completed')).toBeVisible();
  await expect(panel.getByText('5 / 5')).toBeVisible();
  await expect(article.locator('p')).toHaveText(['One.译2One.', 'Two.译2Two.']);
  expect(sent).toEqual([['Title.'], ['One.', 'Two.'], ['New.'], ['End.']]);
});

test('C23 · a replacement moved into another discussion in the same batch loses its old group', async ({ extension }) => {
  const article = await openArticle(extension, '<p>Check port.</p><p>It is open.</p>');
  const sent: string[][] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    sent.push(paragraphs.map(p => p.text));
    const meaning = paragraphs[0]!.text === 'Check port.' ? '端口已开放' : '商店在营业';
    return paragraphs.map(({ id, text }) => ({ id, text: text === 'It is open.' ? meaning : '译' + text }));
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(article.locator('p').last()).toHaveText('It is open.端口已开放');
  await article.evaluate(() => {
    const statement = document.querySelectorAll('p')[1]!;
    const copy = statement.cloneNode(true);
    statement.replaceWith(copy);
    document.body.insertAdjacentHTML('beforeend', '<h2>Business.</h2><p>Check shop.</p>');
    document.body.append(copy);
  });
  await expect(article.locator('p').last()).toHaveText('It is open.商店在营业');
  await expect(panel.getByText('1 skipped')).toBeVisible();
  await expect(panel.getByText('5 / 5')).toBeVisible();
  expect(sent).toEqual([['Check port.', 'It is open.'], ['Business.'], ['Check shop.', 'It is open.']]);
});
