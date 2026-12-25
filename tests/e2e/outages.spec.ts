import { openArticle, type Paragraph } from './reading';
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
  await settings.getByRole('button', { name: 'Test translation' }).click();
  await expect(settings.getByRole('alert').filter({ hasText: /quota/i })).toBeVisible();
  await expect(settings.locator('body')).not.toContainText(customModel.apiKey);
});

function reply(id: string, text: string) {
  const content = JSON.stringify({ translations: [{ id, text }] });
  return Response.json({ choices: [{ message: { content } }] });
}

async function start(extension: Extension, html: string, respond: (paragraph: Paragraph) => Response) {
  const article = await openArticle(extension, html);
  extension.mockModel(customModel.baseUrl, async request => {
    const body = await request.json();
    return respond(JSON.parse(body.messages[1].content).paragraphs[0]);
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  return { popup, article };
}

test('A11 · timeouts recover and only the paragraph with three failed attempts needs manual retry', async ({ extension }) => {
  const sent: string[] = [];
  const { article, popup } = await start(extension, '<p>Beginning.</p><p>Middle.</p><p>End.</p>', ({ id, text }) => {
    sent.push(text);
    if (sent.length === 1) return new Response(null, { status: 408 });
    if (text === 'Middle.' && sent.length <= 5) return new Response(null, { status: 503 });
    return reply(id, text === 'Beginning.' ? '开头。' : text === 'Middle.' ? '中间。' : '结尾。');
  });
  await expect(article.getByText('开头。')).toBeVisible();
  await expect(article.getByText('结尾。')).toBeVisible();
  expect(sent).toEqual(['Beginning.', 'Beginning.', 'Middle.', 'Middle.', 'Middle.', 'End.']);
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
  const { article } = await start(extension, '<p>Slow down.</p><p>Next paragraph.</p>', ({ id, text }) => {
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
    const { article, popup } = await start(extension, '<p>First.</p><p>Denied.</p><p>Skipped.</p>', ({ id, text }) => {
      sent.push(text);
      if (text === 'First.') return reply(id, '已翻译。');
      return Response.json({ error: { code, message: 'Bearer ' + customModel.apiKey } }, { status });
    });
    await expect(popup.getByRole('alert')).toContainText(advice);
    await expect(popup.getByRole('alert')).toContainText(customModel.modelId);
    await expect(popup.getByText('1 failed')).toBeVisible();
    await expect(article.getByText('已翻译。')).toBeVisible();
    await expect(article.getByRole('button', { name: 'Retry' })).toHaveCount(0);
    for (const page of [popup, article]) await expect(page.locator('body')).not.toContainText(customModel.apiKey);
    await popup.close();

    const other = await extension.context.newPage();
    await other.route('https://second.test/', route => route.fulfill({ contentType: 'text/html', body: '<p>Second page.</p>' }));
    await other.goto('https://second.test/');
    const blocked = await extension.openPopup(other);
    await blocked.getByRole('button', { name: 'Translate this page' }).click();
    await expect(blocked.getByRole('alert')).toContainText(advice);
    expect(sent).toEqual(['First.', 'Denied.']);
    expect(logs.join('')).not.toContain(customModel.apiKey);
    await blocked.close();

    const settings = await openSettings(extension, other);
    if (status === 401) await saveModel(settings, { ...customModel, apiKey: 'synthetic-replacement' });
    extension.mockModel(customModel.baseUrl, async request => {
      const body = await request.json();
      const input = body.messages[1].content;
      if (input === 'Good morning.') return Response.json({ choices: [{ message: { content: '早上好。' } }] });
      return reply(JSON.parse(input).paragraphs[0].id, '服务已恢复。');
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
  const { article, popup } = await start(extension, '<p>Try again.</p><p>Still queued.</p>', () => {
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
