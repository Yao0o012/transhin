import { test, expect } from './extension';
import { mockTranslations, openArticle, singleParagraph, type Paragraph } from './reading';

type Formatted = Paragraph & { formats?: { id: string; kind: string; start: number; end: number }[] };

test('C26/C27 · reordered names activate their own targets without copying original events or tracking', async ({ extension }) => {
  const article = await openArticle(extension, `<p>Check <a href="#details" id="jump">guide</a>
    before <a href="https://ref.test/private-path" id="ref" target="_blank" rel="opener"
      data-track="private-id" ping="https://ref.test/track"
      onclick="document.title += 'original'; return false">guide</a>.</p><div id="details"></div>`);
  const original = await article.locator('body').innerHTML();
  const visits: string[] = [];
  extension.mockModel('https://ref.test', request => {
    visits.push(request.url);
    return new Response('<title>Reference</title><link rel="icon" href="data:,">',
      { headers: { 'Content-Type': 'text/html' } });
  });
  const sent: string[] = [];
  mockTranslations(extension, async ({ paragraphs }, request) => {
    sent.push(await request.text());
    const { id, formats = [] }: Formatted = singleParagraph(paragraphs);
    return [{ id, text: '打开指南前查看指南。', formats: formats.map(({ id, start }) =>
      start === 6 ? { id, start: 7, end: 9 } : { id, start: 2, end: 4 }) }];
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(popup.getByText('1 completed')).toBeVisible();
  expect(sent).toHaveLength(1);
  expect(sent[0]).not.toMatch(/details|ref\.test|reader\.test|private-|opener|original';/);
  const links = article.getByRole('link', { name: '指南' });
  await expect(links).toHaveCount(2);
  await expect(links.first()).toHaveJSProperty('href', 'https://ref.test/private-path');
  await expect(links.last()).toHaveJSProperty('href', 'https://reader.test/article?private-token#details');
  await expect(article.locator('#ref,#jump,#details')).toHaveCount(3);
  expect(await links.first().evaluate(node => node.getAttributeNames().sort())).toEqual(['href', 'rel', 'target']);
  expect(visits).toEqual([]);
  await popup.close();
  await links.last().focus();
  await article.keyboard.press('Enter');
  await expect(article).toHaveURL(/#details$/);
  const [reference] = await Promise.all([article.waitForEvent('popup'), links.first().click()]);
  await expect(reference).toHaveTitle('Reference');
  expect(await reference.evaluate(() => window.opener === null)).toBe(true);
  await reference.close();
  expect(visits).toEqual(['https://ref.test/private-path']);
  await expect(article).toHaveTitle('');
  await article.locator('#ref').click();
  await expect(article).toHaveTitle('original');
  const reopened = await extension.openPopup(article);
  await reopened.getByRole('button', { name: 'Restore original' }).click();
  await expect.poll(() => article.locator('body').innerHTML()).toBe(original);
  await reopened.close();
  await article.locator('#ref').press('Enter');
  await expect(article).toHaveTitle('originaloriginal');
  expect(visits).toEqual(['https://ref.test/private-path']);
  expect(sent).toHaveLength(1);
});

test('C27 · only ordinary HTTP(S) destinations survive a mixture of controls, downloads and unsafe schemes', async ({ extension }) => {
  const article = await openArticle(extension, `<p>Read <a href="http://ref.test/details">first</a>,
    <a href="https://private:secret@ref.test/log">account</a>,
    <a href="/file" download>file</a>, <a onclick="document.title='action'">action</a>,
    <a href=" JaVaScRiPt:document.title=1">script</a>, <a href="mailto:private@example.test">mail</a>,
    <a href="data:text/html,PRIVATE">data</a>, <a href=" ">empty</a>,
    <a href="#" onclick="document.title='toggle'">toggle</a>.</p>`);
  const sent: string[] = [];
  mockTranslations(extension, async ({ paragraphs }, request) => {
    sent.push(await request.text());
    const { id, text, formats }: Formatted = singleParagraph(paragraphs);
    return [{ id, text: text.replace('Read', '查看这里'), formats }];
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(popup.getByText('1 completed')).toBeVisible();
  const result = article.getByText('查看这里 first, account, file, action, script, mail, data, empty, toggle.', { exact: true });
  await expect(result).toBeVisible();
  expect(await result.locator('a').allTextContents()).toEqual(['first']);
  await expect(result.getByRole('link')).toHaveJSProperty('href', 'http://ref.test/details');
  expect(sent).toHaveLength(1);
  expect(sent[0]).not.toMatch(/ref\.test|reader\.test|private|secret|onclick|javascript|mailto|download/i);
  expect(extension.requests.some(url => url.includes('ref.test'))).toBe(false);
  await popup.close();
  await article.getByText('action', { exact: true }).click();
  await expect(article).toHaveTitle('action');
  await article.getByText('toggle', { exact: true }).click();
  await expect(article).toHaveTitle('toggle');
});

test('C27 · replaced sources and base changes update relative destinations in flight and after display without resending', async ({ extension }) => {
  const article = await openArticle(extension, `<base href="https://ref.test/old/">
    <p>Read <a href="old" id="source" target="_blank">release</a>.</p>`);
  const visits: string[] = [];
  extension.mockModel('https://ref.test', request => {
    visits.push(request.url);
    return new Response('<title>Release</title><link rel="icon" href="data:,">',
      { headers: { 'Content-Type': 'text/html' } });
  });
  const sent: string[] = [];
  const release = Promise.withResolvers<void>();
  mockTranslations(extension, async ({ paragraphs }, request) => {
    sent.push(await request.text());
    await release.promise;
    const { id, formats = [] }: Formatted = singleParagraph(paragraphs);
    return [{ id, text: '阅读版本。', formats: formats.map(({ id }) => ({ id, start: 2, end: 4 })) }];
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect.poll(() => sent.length).toBe(1);
  await article.evaluate(() => {
    document.querySelector('base')!.href = 'https://ref.test/new/';
    document.querySelector('#source')!.outerHTML = '<a href="draft" id="source" target="_blank">release</a>';
  });
  release.resolve();
  await expect(popup.getByText('1 completed')).toBeVisible();
  const link = article.getByRole('link', { name: '版本' });
  await expect(link).toHaveJSProperty('href', 'https://ref.test/new/draft');
  await article.locator('base').evaluate(node => node.setAttribute('href', 'https://ref.test/final/'));
  await expect(link).toHaveJSProperty('href', 'https://ref.test/final/draft');
  await article.locator('#source').evaluate(node => node.setAttribute('href', 'latest'));
  await expect(link).toHaveJSProperty('href', 'https://ref.test/final/latest');
  await article.locator('#source').evaluate(node => node.setAttribute('download', ''));
  await expect(link).toHaveCount(0);
  await expect(article.getByText('阅读版本。', { exact: true })).toBeVisible();
  await article.locator('#source').evaluate(node => node.removeAttribute('download'));
  await expect(link).toHaveJSProperty('href', 'https://ref.test/final/latest');
  await article.waitForTimeout(1200);
  expect(visits).toEqual([]);
  await expect(popup.getByText('1 / 1')).toBeVisible();
  await popup.close();
  const [reference] = await Promise.all([article.waitForEvent('popup'), link.press('Enter')]);
  await expect(reference).toHaveTitle('Release');
  expect(visits).toEqual(['https://ref.test/final/latest']);
  expect(sent).toHaveLength(1);
  expect(sent[0]).not.toMatch(/ref\.test|reader\.test|private-|old|draft/);
});

test('C27 · activation checks the original again even after cancellation stops observation', async ({ extension }) => {
  const article = await openArticle(extension, `<p>Read <a href="#old" id="source">guide</a>.</p>
    <div id="old"></div><div id="new"></div>`);
  const sent: string[] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    const { id, text, formats = [] }: Formatted = singleParagraph(paragraphs);
    sent.push(text);
    return [{ id, text: '阅读指南。', formats: formats.map(({ id }) => ({ id, start: 2, end: 4 })) }];
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(popup.getByText('1 completed')).toBeVisible();
  await popup.getByRole('button', { name: 'Cancel' }).click();
  await popup.close();
  const link = article.getByRole('link', { name: '指南' });
  await article.locator('#source').evaluate(node => node.setAttribute('href', '#new'));
  await link.click();
  await expect(article).toHaveURL(/#new$/);
  await article.locator('#source').evaluate(node => node.setAttribute('href', 'javascript:document.title=1'));
  await link.press('Enter');
  await expect(link).toHaveCount(0);
  await expect(article).toHaveTitle('');
  await expect(article).toHaveURL(/#new$/);
  await expect(article.getByText('阅读指南。', { exact: true })).toBeVisible();
  expect(sent).toEqual(['Read guide.']);
});

test('C28 · nested source links and forged addresses fall back to text with no clickable translation', async ({ extension }) => {
  const article = await openArticle(extension, `<p>Read <a href="/outer">the <em>guide</em></a>.</p>
    <p>Check <a href="/real">details</a>.</p>`);
  // The HTML parser normally closes the outer anchor. Sites can still nest them via DOM APIs.
  await article.locator('em').evaluate(node => node.innerHTML = '<a href="/inner">guide</a>');
  const original = await article.locator('body').innerHTML();
  const forged = '细节 <a href="https://wrong.test">伪造</a> [链接](https://wrong.test)';
  const sent: string[][] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    sent.push(paragraphs.map(item => item.text));
    return paragraphs.map(({ id, text, formats }: Formatted) => text.startsWith('Read')
      ? { id, text: text.replace('Read', '请阅读此'), formats }
      : { id, text: forged, formats: formats?.map(({ id }) => ({ id, start: 0, end: 2, href: 'https://wrong.test' })) });
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(popup.getByText('2 completed')).toBeVisible();
  for (const text of ['请阅读此 the guide.', forged]) {
    const result = article.getByText(text, { exact: true });
    await expect(result).toBeVisible();
    await expect(result.locator('*')).toHaveCount(0);
  }
  expect(sent).toEqual([['Read the guide.', 'Check details.']]);
  expect(extension.requests.some(url => url.includes('wrong.test'))).toBe(false);
  await popup.getByRole('button', { name: 'Restore original' }).click();
  await expect.poll(() => article.locator('body').innerHTML()).toBe(original);
});
