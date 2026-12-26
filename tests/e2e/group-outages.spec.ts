import type { Page } from '@playwright/test';
import { expect, test, type Extension } from './extension';
import { customModel, openSettings } from './models';
import { serial, completion, openArticle, translated, translationRequest } from './reading';
import { readingRequest, selectionArticle, selectionButton } from './selection';

// Freeze the renderer only. Extension messaging and the local HTTP server stay live.
async function pauseClock(page: Page) {
  const clock = await page.context().newCDPSession(page);
  await clock.send('Emulation.setVirtualTimePolicy', { policy: 'pause' });
  return async (budget: number) => {
    const expired = new Promise<void>(resolve => clock.once('Emulation.virtualTimeBudgetExpired', () => resolve()));
    await clock.send('Emulation.setVirtualTimePolicy', { policy: 'advance', budget });
    await expired;
  };
}

const source = '<p>First.</p><p>Second.</p><p>Third.</p>';
const original = ['First.', 'Second.', 'Third.'];

test('C21/C25 · equivalent groups keep context through two retries, then only the clicked position is retried', async ({ extension }) => {
  const article = await openArticle(extension, `<article>${source}</article><article>${source}</article>`);
  const sent: string[][] = [];
  const ids: string[] = [];
  const held = Promise.withResolvers<void>();
  extension.mockModel(customModel.baseUrl, async request => {
    const { paragraphs } = await translationRequest(request);
    sent.push(paragraphs.map(item => item.text));
    ids.push(...paragraphs.map(item => item.id));
    await held.promise;
    if (sent.length <= 3) return new Response(null, { status: sent.length === 1 ? 408 : 503 });
    return translated(paragraphs.map(({ id }) => ({ id, text: '恢复。' })));
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect.poll(() => sent).toEqual([original]);
  const advance = await pauseClock(article);
  held.resolve();
  for (const [index, delay] of [500, 1000].entries()) {
    await expect(panel.getByText('Waiting to retry')).toBeVisible();
    await expect(panel.getByText('6 pending')).toBeVisible();
    await advance(delay - 1);
    expect(sent).toHaveLength(index + 1);
    await advance(1);
    await expect.poll(() => sent.length).toBe(index + 2);
    expect(sent.at(-1)).toEqual(original);
  }
  await expect(panel.getByText('6 failed')).toBeVisible();
  await expect(panel.getByText('6 / 6')).toBeVisible();
  await panel.close();
  const failed = [...original, ...original].map(text => text + 'Translation failed. Retry');
  const paragraphs = article.locator('p');
  await expect(paragraphs).toHaveText(failed);
  await paragraphs.nth(4).getByRole('button', { name: 'Retry' }).click({ force: true });
  await advance(2000);
  failed[4] = 'Second.恢复。';
  await expect(paragraphs).toHaveText(failed);
  expect(sent).toEqual([original, original, original, ['Second.']]);
  expect(new Set(ids).size).toBe(10);
});

test('C25 · hiding a position on the last failed attempt cannot buy another attempt on reveal', async ({ extension }) => {
  const article = await openArticle(extension, source);
  const sent: string[][] = [];
  const last = Promise.withResolvers<void>();
  extension.mockModel(customModel.baseUrl, async request => {
    const { paragraphs } = await translationRequest(request);
    sent.push(paragraphs.map(item => item.text));
    if (sent.length === 3) await last.promise;
    return new Response(null, { status: 503 });
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect.poll(() => sent).toEqual([original, original, original]);
  const middle = article.locator('p').nth(1);
  await middle.evaluate(node => node.setAttribute('hidden', ''));
  await expect(panel.getByText('1 skipped')).toBeVisible();
  last.resolve();
  await expect(panel.getByText('2 failed')).toBeVisible();
  await middle.evaluate(node => node.removeAttribute('hidden'));
  await expect(panel.getByText('3 failed')).toBeVisible();
  await expect(panel.getByText('3 / 3')).toBeVisible();
  await expect(middle).toHaveText('Second.Translation failed. Retry');
  expect(sent).toEqual([original, original, original]);
});

test('C25 · account stops count live recipients, survive a style change and require a new action after repair', async ({ extension }) => {
  const article = await serial.openArticle(extension, `<style></style><h1>Opening.</h1>
    <article id="sender">${source}</article><article id="copy">${source}</article><p>Later.</p>`);
  const sent: string[][] = [];
  const held = Promise.withResolvers<void>();
  const privateError = 'Private service message';
  let repaired = false;
  extension.mockModel(serial.model.baseUrl, async request => {
    const { messages } = await request.clone().json();
    if (messages[1].content === 'Good morning.') {
      sent.push(['sample']);
      repaired = true;
      return completion('早上好。');
    }
    const { paragraphs } = await translationRequest(request);
    sent.push(paragraphs.map(item => item.text));
    if (sent.length === 1 || repaired) return translated(paragraphs.map(({ id, text }) => ({ id, text: '译 ' + text })));
    await held.promise;
    return Response.json({ error: { message: privateError + customModel.apiKey } }, { status: 401 });
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect.poll(() => sent).toEqual([['Opening.'], original]);
  await article.locator('#sender').evaluate(node => node.remove());
  await expect(panel.getByText('3 skipped')).toBeVisible();
  await article.evaluate(() => document.querySelector('style')!.sheet!.insertRule('#copy p:last-child { visibility:hidden }'));
  held.resolve();
  await expect(panel.getByRole('alert')).toContainText('API key');
  await expect(panel.getByText('2 failed')).toBeVisible();
  await expect(panel.getByText('4 skipped')).toBeVisible();
  await expect(panel.getByText('1 completed')).toBeVisible();
  await expect(panel.getByText('1 cancelled')).toBeVisible();
  await expect(article.locator('h1')).toHaveText('Opening.译 Opening.');
  await expect(article.locator('p')).toHaveText([...original, 'Later.']);
  await expect(article.getByRole('button', { name: 'Retry' })).toHaveCount(0);
  for (const page of [panel, article]) {
    await expect(page.locator('body')).not.toContainText(privateError);
    await expect(page.locator('body')).not.toContainText(customModel.apiKey);
  }
  await panel.close();
  const settings = await openSettings(extension, article);
  await settings.getByRole('link', { name: 'Preferences' }).click();
  await settings.getByRole('radio', { name: 'Academic papers' }).check();
  await expect(settings.getByRole('status')).toContainText(/saved/i);
  const other = await extension.context.newPage();
  await other.route('https://second.test/', route => route.fulfill({ contentType: 'text/html', body: source }));
  await other.goto('https://second.test/');
  const blocked = await extension.openPopup(other);
  await expect(blocked.getByRole('main')).toContainText('Academic papers');
  await blocked.getByRole('button', { name: 'Translate this page' }).click();
  await expect(blocked.getByRole('alert')).toContainText('API key');
  await blocked.close();
  await other.locator('p').first().selectText();
  await selectionButton(other).click();
  await expect(other.getByRole('dialog')).toContainText('API key');
  await expect(other.getByRole('dialog').getByRole('button', { name: 'Retry' })).toHaveCount(0);
  expect(sent).toEqual([['Opening.'], original]);

  await settings.bringToFront();
  await settings.getByRole('link', { name: 'Models' }).click();
  await settings.getByRole('button', { name: 'Test translation' }).click();
  await expect(settings.getByText('早上好。')).toBeVisible();
  const reopened = await extension.openPopup(other);
  await expect(reopened.getByRole('alert')).toContainText('API key');
  await expect(other.getByRole('dialog')).toContainText('API key');
  expect(sent).toEqual([['Opening.'], original, ['sample']]);
  await reopened.getByRole('button', { name: 'Restore original' }).click();
  await reopened.getByRole('button', { name: 'Translate this page' }).click();
  await expect(reopened.getByText('3 completed')).toBeVisible();
  await expect(other.locator('p')).toHaveText(['First.译 First.', 'Second.译 Second.', 'Third.译 Third.']);
  expect(sent).toEqual([['Opening.'], original, ['sample'], original]);
});

test('C24/C25 · removing the middle and scrolling cannot merge a split retry with the next copy or new text', async ({ extension }) => {
  await splitRetry(extension, false);
});

test('C24/C25 · a replacement before its neighbour is removed also preserves the split retry', async ({ extension }) => {
  await splitRetry(extension, true);
});

async function splitRetry(extension: Extension, cloneFirst: boolean) {
  const article = await serial.openArticle(extension, source + source);
  const sent: string[][] = [];
  const times: number[] = [];
  extension.mockModel(serial.model.baseUrl, async request => {
    const { paragraphs } = await translationRequest(request);
    sent.push(paragraphs.map(item => item.text));
    times.push(Date.now());
    if (sent.length === 1) return new Response(null, { status: 429, headers: { 'Retry-After': '3' } });
    if (sent.length === 2) return new Response(null, { status: 503 });
    return translated(paragraphs.map(({ id, text }) => ({ id, text: '译 ' + sent.length + ' ' + text })));
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(panel.getByText('Waiting to retry')).toBeVisible();
  await panel.getByRole('button', { name: 'Pause' }).click();
  await expect(panel.getByRole('heading', { name: 'Paused' })).toBeVisible();
  await panel.close();
  const other = await extension.context.newPage();
  await other.bringToFront();
  await article.evaluate(cloneFirst => {
    const paragraphs = document.querySelectorAll('p');
    if (!cloneFirst) paragraphs[1]!.remove();
    paragraphs[2]!.style.marginTop = '300vh';
    const replacement = paragraphs[2]!.cloneNode(true) as HTMLElement;
    paragraphs[2]!.replaceWith(replacement);
    if (cloneFirst) paragraphs[1]!.remove();
    replacement.replaceWith(replacement.cloneNode(true));
    document.body.insertAdjacentHTML('beforeend', '<p>New text.</p>');
    window.scrollTo(0, document.body.scrollHeight);
  }, cloneFirst);
  const reopened = await extension.openPopup(article);
  await expect(reopened.getByRole('heading', { name: 'Paused' })).toBeVisible();
  await expect(reopened.getByText('1 skipped')).toBeVisible();
  await expect(reopened.getByText('6 pending')).toBeVisible();
  expect(sent).toEqual([original]);
  await reopened.getByRole('button', { name: 'Resume' }).click();
  await expect(reopened.getByText('6 completed')).toBeVisible({ timeout: 8000 });
  // A 503 delays only this split. The other group and the independent
  // positions use the free slot while its second retry waits.
  expect(sent).toEqual([original, ['Third.'], original, ['New text.'], ['First.'], ['Third.']]);
  expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(3000);
  expect(times[5]! - times[1]!).toBeGreaterThanOrEqual(1000);
  await expect(article.locator('p')).toHaveText([
    'First.译 5 First.', 'Third.译 6 Third.', 'First.译 3 First.', 'Second.译 3 Second.', 'Third.译 3 Third.', 'New text.译 4 New text.',
  ]);
}

test('C25 · a later selection deadline costs no page attempt, but a stale final result cannot earn a fourth', async ({ extension }) => {
  const article = await selectionArticle(extension, source);
  const other = await extension.context.newPage();
  await other.route('https://second.test/', route => route.fulfill({ contentType: 'text/html', body: '<p>Check this.</p>' }));
  await other.goto('https://second.test/');
  const initial = await extension.openPopup(other);
  await expect(initial.getByRole('button', { name: 'Translate this page' })).toBeEnabled();
  await initial.close();

  const sent: string[][] = [];
  const times: number[] = [];
  const last = Promise.withResolvers<void>();
  extension.mockModel(customModel.baseUrl, async request => {
    const input = await readingRequest(request);
    times.push(Date.now());
    sent.push('paragraphs' in input ? input.paragraphs.map(item => item.text) : [input.text]);
    if (sent.length === 1 || !('paragraphs' in input)) {
      return new Response(null, { status: 429, headers: { 'Retry-After': '2' } });
    }
    if (sent.length === 3) return new Response(null, { status: 503 });
    await last.promise;
    return translated(input.paragraphs.map(({ id, text }) => ({ id, text: '译 ' + text })));
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await expect(panel.getByText('Waiting to retry')).toBeVisible();
  await panel.close();
  await other.bringToFront();
  await other.locator('p').selectText();
  await selectionButton(other).click();
  const dialog = other.getByRole('dialog');
  await expect(dialog).toContainText('Waiting to retry');
  await expect.poll(() => sent.length).toBe(2);
  await expect(dialog).toContainText('Waiting to retry');
  const reopened = await extension.openPopup(article);
  await expect(reopened.getByText('Waiting to retry')).toBeVisible();
  await expect.poll(() => sent).toEqual([original, ['Check this.'], original, original]);
  expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(2000);
  expect(times[2]! - times[1]!).toBeGreaterThanOrEqual(2000);
  expect(times[3]! - times[2]!).toBeGreaterThanOrEqual(1000);
  const middle = article.locator('p').nth(1);
  await middle.evaluate(node => node.setAttribute('hidden', ''));
  await expect(reopened.getByText('1 skipped')).toBeVisible();
  last.resolve();
  await expect(reopened.getByText('2 completed')).toBeVisible();
  await middle.evaluate(node => node.removeAttribute('hidden'));
  await expect(reopened.getByText(/^\d+ skipped$/)).toHaveCount(0);
  await expect(reopened.getByText('3 / 3')).toBeVisible();
  expect(sent).toEqual([original, ['Check this.'], original, original]);
  await expect(reopened.getByText('1 failed')).toBeVisible();
  await expect(article.locator('p')).toHaveText(['First.译 First.', 'Second.Translation failed. Retry', 'Third.译 Third.']);
});

test('C25 · an equivalent article replacing the sender during a retry inherits the in-flight attempt', async ({ extension }) => {
  const article = await openArticle(extension, `<article id="sender">${source}</article>`);
  const sent: string[][] = [];
  const retry = Promise.withResolvers<void>();
  extension.mockModel(customModel.baseUrl, async request => {
    const { paragraphs } = await translationRequest(request);
    sent.push(paragraphs.map(item => item.text));
    if (sent.length === 2) await retry.promise;
    return new Response(null, { status: 503 });
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect.poll(() => sent).toEqual([original, original]);
  await article.evaluate(html => {
    document.querySelector('article')!.hidden = true;
    document.body.insertAdjacentHTML('beforeend', html);
  }, `<article id="copy">${source}</article>`);
  await expect(panel.getByText('3 / 6')).toBeVisible();
  await expect(panel.getByText('3 skipped')).toBeVisible();
  retry.resolve();
  await expect(panel.getByText('3 failed')).toBeVisible();
  await expect(article.locator('#sender p')).toHaveText(original);
  await expect(article.locator('#copy p')).toHaveText(original.map(text => text + 'Translation failed. Retry'));
  expect(sent).toEqual([original, original, original]);
});

test('C25 · revealing a sender after its equivalent copy exhausts the group restores failure without single sends', async ({ extension }) => {
  const article = await openArticle(extension, `<article id="sender">${source}</article><article>${source}</article>`);
  const sent: string[][] = [];
  const first = Promise.withResolvers<void>();
  extension.mockModel(customModel.baseUrl, async request => {
    const { paragraphs } = await translationRequest(request);
    sent.push(paragraphs.map(item => item.text));
    await first.promise;
    return new Response(null, { status: 503 });
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect.poll(() => sent).toEqual([original]);
  const sender = article.locator('#sender');
  await sender.evaluate(node => node.setAttribute('hidden', ''));
  await expect(panel.getByText('3 skipped')).toBeVisible();
  first.resolve();
  await expect(panel.getByText('3 failed')).toBeVisible();
  await sender.evaluate(node => node.removeAttribute('hidden'));
  await expect(panel.getByText(/^\d+ skipped$/)).toHaveCount(0);
  await expect(panel.getByText('6 failed')).toBeVisible();
  await expect(sender.locator('p')).toHaveText(original.map(text => text + 'Translation failed. Retry'));
  expect(sent).toEqual([original, original, original]);
});
