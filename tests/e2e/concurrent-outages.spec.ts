import { expect, test } from './extension';
import { customModel } from './models';
import { openArticle, translated, singleParagraph, translationRequest } from './reading';

test('D26 · a temporary outage with Retry-After delays only the failed batch and releases its slot', async ({ extension }) => {
  const article = await openArticle(extension, '<p>First.</p><hr><p>Second.</p><hr><p>Third.</p><hr><p>Fourth.</p>');
  const calls: { text: string; id: string; time: number }[] = [];
  const failure = Promise.withResolvers<void>();
  const held = Promise.withResolvers<void>();
  extension.mockModel(customModel.baseUrl, async request => {
    const { id, text } = singleParagraph((await translationRequest(request)).paragraphs);
    const retry = calls.some(call => call.text === text);
    calls.push({ text, id, time: Date.now() });
    if (text === 'Second.' && !retry) {
      await failure.promise;
      return new Response(null, { status: 503, headers: { 'Retry-After': '2' } });
    }
    if (text === 'First.' || text === 'Third.') await held.promise;
    return translated([{ id, text: '译' + text }]);
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect.poll(() => calls.length).toBe(3);
  const start = Date.now();
  failure.resolve();
  await expect(article.locator('p').last()).toHaveText('Fourth.译Fourth.');
  await expect(article.locator('p').nth(1)).toHaveText('Second.译Second.');
  expect(calls.map(call => call.text)).toEqual(['First.', 'Second.', 'Third.', 'Fourth.', 'Second.']);
  expect(calls[3]!.time - start).toBeLessThan(2000);
  expect(calls[4]!.time - start).toBeGreaterThanOrEqual(2000);
  expect(new Set(calls.map(call => call.id)).size).toEqual(5);
  await expect(panel.getByText('2 pending')).toBeVisible();
  held.resolve();
  await expect(panel.getByText('4 completed')).toBeVisible();
});

test('D26 · a prepared batch honors concurrent rate limits without spending either retry', async ({ extension }) => {
  const article = await openArticle(extension, '<p>First.</p><hr><p>Second.</p><hr><p>Third.</p>');
  // Delay the third real Chrome host check after it has reserved tokens.
  const worker = extension.context.serviceWorkers().find(worker => worker.url().includes(extension.id))!;
  const gate = await worker.evaluateHandle(() => {
    const contains = chrome.permissions.contains.bind(chrome.permissions);
    const permission = Promise.withResolvers<void>();
    const pending = Promise.withResolvers<void>();
    chrome.permissions.contains = (async (permissions: chrome.permissions.Permissions) => {
      const allowed = await contains(permissions);
      const { usageReservations } = await chrome.storage.session.get<{ usageReservations?: unknown[] }>('usageReservations');
      if (usageReservations?.length === 3) {
        pending.resolve();
        await permission.promise;
      }
      return allowed;
    }) as typeof chrome.permissions.contains;
    return { release: permission.resolve, pending: pending.promise };
  });
  const calls: { id: string; text: string; time: number }[] = [];
  const slow = Promise.withResolvers<void>();
  const fast = Promise.withResolvers<void>();
  extension.mockModel(customModel.baseUrl, async request => {
    const { id, text } = singleParagraph((await translationRequest(request)).paragraphs);
    const attempt = calls.filter(item => item.text === text).length + 1;
    calls.push({ id, text, time: Date.now() });
    if (attempt === 1 && text !== 'Third.') {
      const longer = text === 'Second.';
      await (longer ? fast : slow).promise;
      return new Response(null, { status: 429, headers: { 'Retry-After': longer ? '3' : '1' } });
    }
    // HTTP 408 on a reused connection may be replayed by Chromium
    // inside a single fetch. Use gateway timeouts to test extension retries.
    if (text === 'Third.' && attempt < 3) return new Response(null, { status: 504 });
    return translated([{ id, text: '译' + text }]);
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await gate.evaluate(state => state.pending);
  await expect.poll(() => calls.map(call => call.text)).toEqual(['First.', 'Second.']);
  const start = Date.now();
  fast.resolve();
  await expect(panel.getByText('Waiting to retry')).toBeVisible();
  slow.resolve();
  await gate.evaluate(state => state.release());
  await expect(panel.getByText('3 completed')).toBeVisible({ timeout: 9000 });
  expect(calls.slice(2).map(call => call.text).sort()).toEqual(['First.', 'Second.', 'Third.', 'Third.', 'Third.']);
  expect(calls[2]!.time - start).toBeGreaterThanOrEqual(3000);
  expect(new Set(calls.map(call => call.id)).size).toBe(7);
  const times = calls.filter(call => call.text === 'Third.').map(call => call.time);
  expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(500);
  expect(times[2]! - times[1]!).toBeGreaterThanOrEqual(1000);
});

test('D26 · a hanging transport times out, frees its slot and retries without delaying other batches', async ({ extension }) => {
  test.setTimeout(50_000);
  const article = await openArticle(extension, '<p>Hanging.</p><hr><p>Temporary.</p><hr><p>Healthy.</p><hr><p>More.</p>');
  const calls: { id: string; text: string; time: number }[] = [];
  let disconnected = 0;
  extension.mockModel(customModel.baseUrl, async request => {
    const { id, text } = singleParagraph((await translationRequest(request)).paragraphs);
    const retry = calls.some(call => call.text === text);
    calls.push({ id, text, time: Date.now() });
    if (!retry && text === 'Hanging.') {
      await new Promise<void>(resolve => request.signal.addEventListener('abort', () => resolve(), { once: true }));
      disconnected = Date.now();
      return Response.error();
    }
    if (!retry && text === 'Temporary.') return new Response(null, { status: 503 });
    return translated([{ id, text: '译' + text }]);
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(panel.getByText('3 completed')).toBeVisible({ timeout: 8500 });
  await expect(panel.getByText('1 pending')).toBeVisible();
  expect(disconnected).toBe(0);
  await expect(panel.getByText('4 completed')).toBeVisible({ timeout: 32_000 });
  const hanging = calls.filter(call => call.text === 'Hanging.');
  expect(hanging).toHaveLength(2);
  expect(disconnected - hanging[0]!.time).toBeGreaterThan(24_000);
  expect(hanging[1]!.time - hanging[0]!.time).toBeGreaterThan(25_000);
  expect(hanging[1]!.time).toBeGreaterThan(disconnected);
  expect(calls.map(call => call.text).sort()).toEqual(['Hanging.', 'Hanging.', 'Healthy.', 'More.', 'Temporary.', 'Temporary.']);
  expect(new Set(calls.map(call => call.id)).size).toBe(6);
});
