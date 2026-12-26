import { serial, completion, openArticle, translated, translationRequest, type Paragraph, singleParagraph } from './reading';
import { expect, test, type Extension } from './extension';
import { customModel, openSettings, saveModel } from './models';

test('A11 · the settings page distinguishes rate limits from exhausted credit without echoing the response', async ({ extension }) => {
  const settings = await openSettings(extension);
  await saveModel(settings);
  extension.mockModel(customModel.baseUrl, request => Response.json({
    error: {
      code: request.method === 'GET' ? 'rate_limit_error' : 'insufficient_quota',
      message: 'Bearer ' + customModel.apiKey,
    },
  }, { status: 429 }));
  await settings.getByRole('button', { name: 'Load models' }).click();
  await extension.answerPermission(true);
  await expect(settings.getByRole('alert')).toContainText(/rate limit/i);
  // The saved connection's default one-second cooldown applies to the sample too.
  await new Promise(resolve => setTimeout(resolve, 1100));
  await settings.getByRole('button', { name: 'Test translation' }).click();
  await expect(settings.getByRole('alert').filter({ hasText: /quota/i })).toBeVisible();
  await expect(settings.locator('body')).not.toContainText(customModel.apiKey);
});

function reply(id: string, text: string) {
  return translated([{ id, text }]);
}

async function start(extension: Extension, html: string, respond: (paragraph: Paragraph) => Response) {
  const article = await serial.openArticle(extension, html);
  extension.mockModel(serial.model.baseUrl, async request => {
    const { paragraphs } = await translationRequest(request);
    return respond(singleParagraph(paragraphs));
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  return { popup, article };
}

test('A11 · timeouts recover and only the paragraph with three failed attempts needs manual retry', async ({ extension }) => {
  const sent: string[] = [];
  const { article, popup } = await start(extension, '<p>Beginning.</p><hr><p>Middle.</p><hr><p>End.</p>', ({ id, text }) => {
    sent.push(text);
    if (sent.length === 1) return new Response(null, { status: 408 });
    if (text === 'Middle.' && sent.filter(item => item === text).length <= 3) return new Response(null, { status: 503 });
    return reply(id, text === 'Beginning.' ? '开头。' : text === 'Middle.' ? '中间。' : '结尾。');
  });
  await expect(article.getByText('开头。')).toBeVisible();
  await expect(article.getByText('结尾。')).toBeVisible();
  await expect(popup.getByText('1 failed')).toBeVisible();
  expect(sent).toEqual(['Beginning.', 'Middle.', 'End.', 'Beginning.', 'Middle.', 'Middle.']);
  await popup.close();
  const retry = article.getByRole('button', { name: 'Retry' });
  await expect(retry).toHaveCount(1);
  await retry.click();
  await expect(article.getByText('中间。')).toBeVisible();
  await expect(retry).toHaveCount(0);
  expect(sent.slice(6)).toEqual(['Middle.']);
});

test('A11 · throttling delays retries and the next paragraph until the service deadline', async ({ extension }) => {
  const times: number[] = [];
  const { article } = await start(extension, '<p>Slow down.</p><hr><p>Next paragraph.</p>', ({ id, text }) => {
    times.push(Date.now());
    if (times.length === 1) return new Response(null, { status: 429, headers: { 'Retry-After': '2' } });
    return reply(id, text === 'Slow down.' ? '慢一点。' : '下一段。');
  });
  await expect(article.getByText('下一段。')).toBeVisible({ timeout: 8_000 });
  await expect(article.getByText('慢一点。')).toBeVisible();
  expect(times).toHaveLength(3);
  expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(2_000);
});

test('A11/A12 · restoring during backoff ends the old queue and a new task respects the same service deadline', async ({ extension }) => {
  const times: number[] = [];
  const { article, popup } = await start(extension, '<p>Try again.</p>', ({ id }) => {
    times.push(Date.now());
    if (times.length === 1) return new Response(null, { status: 429, headers: { 'Retry-After': '3' } });
    return reply(id, '重新开始。');
  });
  await expect(popup.getByText('Waiting to retry')).toBeVisible();
  await popup.getByRole('button', { name: 'Restore original' }).click();
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await expect(article.getByText('重新开始。')).toBeVisible({ timeout: 8_000 });
  expect(times).toHaveLength(2);
  expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(3_000);
});

for (const [status, code, advice] of [
  [401, 'invalid_api_key', 'API key'],
  [429, 'insufficient_quota', 'quota'],
] as const) {
  test(`A11 · ${code} stops that profile across pages until the reader fixes it`, async ({ extension }) => {
    const sent: string[] = [];
    const logs: string[] = [];
    extension.context.on('console', message => logs.push(message.text()));
    const { article, popup } = await start(extension, '<p>First.</p><hr><p>Denied.</p><hr><p>Skipped.</p>', ({ id, text }) => {
      sent.push(text);
      if (text === 'First.') return reply(id, '已翻译。');
      return Response.json({ error: { code, message: 'Bearer ' + serial.model.apiKey } }, { status });
    });
    await expect(popup.getByRole('alert')).toContainText(advice);
    await expect(popup.getByRole('alert')).toContainText(serial.model.modelId);
    await expect(popup.getByText('1 failed')).toBeVisible();
    await expect(article.getByText('已翻译。')).toBeVisible();
    await expect(article.getByRole('button', { name: 'Retry' })).toHaveCount(0);
    for (const page of [popup, article]) await expect(page.locator('body')).not.toContainText(serial.model.apiKey);
    await popup.close();

    const other = await extension.context.newPage();
    await other.route('https://second.test/', route => route.fulfill({ contentType: 'text/html', body: '<p>Second page.</p>' }));
    await other.goto('https://second.test/');
    const blocked = await extension.openPopup(other);
    await blocked.getByRole('button', { name: 'Translate this page' }).click();
    await expect(blocked.getByRole('alert')).toContainText(advice);
    expect(sent).toEqual(['First.', 'Denied.']);
    expect(logs.join('')).not.toContain(serial.model.apiKey);
    await blocked.close();

    const settings = await openSettings(extension, other);
    if (status === 401) await saveModel(settings, { ...serial.model, apiKey: 'synthetic-replacement' });
    extension.mockModel(serial.model.baseUrl, async request => {
      const body = await request.json();
      const input = body.messages[1].content;
      if (input === 'Good morning.') return completion('早上好。');
      return reply(singleParagraph(JSON.parse(input).paragraphs).id, '服务已恢复。');
    });
    await settings.getByRole('button', { name: 'Test translation' }).click();
    await expect(settings.getByText('早上好。')).toBeVisible();
    await settings.close();
    const reopened = await extension.openPopup(other);
    await reopened.getByRole('button', { name: 'Restore original' }).click();
    await reopened.getByRole('button', { name: 'Translate this page' }).click();
    await expect(other.getByText('服务已恢复。')).toBeVisible();
  });
}

test('A10/A11/A12 · switching tabs holds the retry and cancel stops the next backoff', async ({ extension }) => {
  const times: number[] = [];
  const { article, popup } = await start(extension, '<p>Try again.</p><hr><p>Still queued.</p>', () => {
    times.push(Date.now());
    return new Response(null, { status: 429 });
  });
  await expect(popup.getByText('Waiting to retry')).toBeVisible();
  await popup.close();
  const other = await extension.context.newPage();
  await other.bringToFront();
  // Observe the full first retry window with this document inactive.
  await new Promise(resolve => setTimeout(resolve, 1250));
  expect(times).toHaveLength(1);
  const resumed = await extension.openPopup(article);
  await expect.poll(() => times.length).toBe(2);
  await expect(resumed.getByText('Waiting to retry')).toBeVisible();
  await resumed.getByRole('button', { name: 'Cancel' }).click();
  await expect(resumed.getByText('Cancelled', { exact: true })).toBeVisible();
  await new Promise(resolve => setTimeout(resolve, 2250));
  expect(times).toHaveLength(2);
  await expect(article.getByRole('button', { name: 'Retry' })).toHaveCount(0);
});

test('A11 · a late 401 cannot block a replacement key after its successful sample', async ({ extension }) => {
  const article = await openArticle(extension, '<p>Start reading.</p>');
  const gate = Promise.withResolvers<void>();
  const keys: (string | null)[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    keys.push(request.headers.get('authorization'));
    if (keys.length === 1) {
      await gate.promise;
      return new Response(null, { status: 401 });
    }
    const input = (await request.json()).messages[1].content;
    if (input === 'Good morning.') return completion('早安。');
    return reply(singleParagraph(JSON.parse(input).paragraphs).id, '开始阅读。');
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect.poll(() => keys.length).toBe(1);
  await popup.close();
  const settings = await openSettings(extension, article);
  await saveModel(settings, { ...customModel, apiKey: 'synthetic-new-key' });
  await settings.getByRole('button', { name: 'Test translation' }).click();
  await expect(settings.getByText('早安。')).toBeVisible();
  gate.resolve();
  await settings.close();
  const reopened = await extension.openPopup(article);
  await expect(reopened.getByText('Stopped', { exact: true })).toBeVisible();
  await reopened.getByRole('button', { name: 'Retranslate' }).click();
  await expect(article.getByText('开始阅读。')).toBeVisible();
  expect(keys).toEqual(['Bearer ' + customModel.apiKey, 'Bearer synthetic-new-key', 'Bearer synthetic-new-key']);
});

test('A11 · overlapping 401 and 429 stop page requests and preserve the sample cooldown', async ({ extension }) => {
  const article = await openArticle(extension, '<p>First.</p>');
  const release = Promise.withResolvers<void>();
  const sent: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const sample = (await request.json()).messages[1].content === 'Good morning.';
    sent.push(sample ? 'sample' : 'article');
    if (!sample) {
      await release.promise;
      return new Response(null, { status: 401 });
    }
    release.resolve();
    return new Response(null, { status: 429, headers: { 'Retry-After': '120' } });
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect.poll(() => sent).toEqual(['article']);
  await popup.close();
  const settings = await openSettings(extension, article);
  const probe = settings.getByRole('button', { name: 'Test translation' });
  await probe.click();
  await expect(settings.getByRole('alert')).toContainText('Rate limit');
  await probe.click();
  await expect(settings.getByRole('alert')).toContainText('Rate limit');
  await settings.close();

  const reopened = await extension.openPopup(article);
  await expect(reopened.getByRole('alert')).toContainText('API key');
  await reopened.getByRole('button', { name: 'Restore original' }).click();
  await reopened.getByRole('button', { name: 'Translate this page' }).click();
  await expect(reopened.getByRole('alert')).toContainText('API key');
  expect(sent).toEqual(['article', 'sample']);
});

for (const first of ['GET', 'POST']) {
  test(`A11 · a ${first} cooldown applies to both lists and translations on that same connection`, async ({ extension }) => {
    const settings = await openSettings(extension);
    await saveModel(settings);
    const methods: string[] = [];
    extension.mockModel(customModel.baseUrl, request => {
      methods.push(request.method);
      return new Response(null, { status: 429, headers: { 'Retry-After': '120' } });
    });
    const list = settings.getByRole('button', { name: 'Load models' });
    const probe = settings.getByRole('button', { name: 'Test translation' });
    const [start, other] = first === 'GET' ? [list, probe] : [probe, list];
    await start.click();
    await extension.answerPermission(true);
    const alerts = settings.getByRole('alert').filter({ hasText: 'Rate limit' });
    await expect(alerts).toHaveCount(1);
    await other.click();
    await expect(alerts).toHaveCount(2);
    expect(methods).toEqual([first]);
  });
}
