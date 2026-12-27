import { expect, test, type Extension } from './extension';
import { serial, singleParagraph, translationRequest } from './reading';
import { selectionArticle, selectionButton } from './selection';

test.use({ loadAtStartup: true });

async function settings(extension: Extension) {
  const page = await extension.context.newPage();
  await page.goto('chrome-extension://' + extension.id + '/options.html#usage');
  await expect(page.getByLabel('Local translation cache')).toBeEnabled();
  return page;
}

async function twoWindows(extension: Extension) {
  const first = await settings(extension);
  const second = await settings(extension);
  await second.evaluate(async () => {
    const tab = await chrome.tabs.getCurrent();
    await chrome.windows.create({ tabId: tab!.id });
  });
  return [first, second] as const;
}

test('D04 · concurrent changes to separate fields in each settings group survive restart', async ({ extension }) => {
  const [first, second] = await twoWindows(extension);
  await first.getByLabel('Paragraphs per batch').fill('2');
  await second.getByLabel('Unicode code points per batch').fill('101');
  await first.getByLabel('Cloud requests').fill('1');
  await second.getByLabel('Local requests').fill('4');
  await first.getByLabel('Tokens per page').fill('12345');
  await first.getByLabel('Limit each day').press('Space');
  await second.getByLabel('Tokens per day').fill('67890');
  await second.getByLabel('Limit each page').press('Space');
  for (const [save, saved] of [
    ['Save batch settings', 'Batch settings saved'],
    ['Save concurrency settings', 'Concurrency settings saved'],
    ['Save token limits', 'Token limits saved'],
  ] as const) {
    await Promise.all([first, second].map(async page => {
      await page.getByRole('button', { name: save }).press('Enter');
      await expect(page.getByText(saved)).toBeVisible();
    }));
  }
  await extension.restart();
  const reopened = await settings(extension);
  await expect(reopened.getByLabel('Paragraphs per batch')).toHaveValue('2');
  await expect(reopened.getByLabel('Unicode code points per batch')).toHaveValue('101');
  await expect(reopened.getByLabel('Cloud requests')).toHaveValue('1');
  await expect(reopened.getByLabel('Local requests')).toHaveValue('4');
  await expect(reopened.getByLabel('Tokens per page')).toHaveValue('12345');
  await expect(reopened.getByLabel('Limit each day')).not.toBeChecked();
  await expect(reopened.getByLabel('Tokens per day')).toHaveValue('67890');
  await expect(reopened.getByLabel('Limit each page')).not.toBeChecked();
  expect(extension.requests).toEqual([]);
});

test('D04 · a stale draft cannot replace a newer value or partially apply its other edits', async ({ extension }) => {
  const [first, second] = await twoWindows(extension);
  await first.getByLabel('Tokens per day').fill('47000');
  await second.getByLabel('Tokens per day').fill('48000');
  await second.getByLabel('Tokens per page').fill('12000');
  await second.getByLabel('Limit each page').press('Space');
  await first.getByLabel('Tokens per day').press('Enter');
  await expect(first.getByText('Token limits saved')).toBeVisible();
  await second.getByLabel('Tokens per day').press('Enter');
  await expect(second.getByRole('alert')).toContainText('changed in another window');
  await expect(second.getByLabel('Tokens per day')).toHaveValue('48000');
  await expect(second.getByLabel('Tokens per page')).toHaveValue('12000');
  await expect(second.getByLabel('Limit each page')).not.toBeChecked();
  await second.getByRole('button', { name: 'Reload saved values' }).press('Enter');
  await expect(second.getByLabel('Tokens per day')).toHaveValue('47000');
  await expect(second.getByLabel('Tokens per page')).toHaveValue('50000');
  await expect(second.getByLabel('Limit each page')).toBeChecked();
  await second.getByLabel('Tokens per day').fill('51000');
  await second.getByLabel('Tokens per day').press('Enter');
  await expect(second.getByText('Token limits saved')).toBeVisible();
  await first.getByRole('button', { name: 'Restore token defaults' }).press('Enter');
  await expect(first.getByRole('alert')).toContainText('changed in another window');
  await first.reload();
  await expect(first.getByLabel('Tokens per day')).toHaveValue('51000');
  expect(extension.requests).toEqual([]);
});

test('D01/D04 · failed saves keep the draft, repaired settings govern dispatch after restart', async ({ extension }) => {
  const body = '<p>First example.</p><p>Second example.</p>';
  const article = await selectionArticle(extension, body, serial.model);
  await article.locator('p').first().selectText();
  await expect(selectionButton(article)).toBeVisible();
  const initial = await extension.openPopup(article);
  for (const scope of ['This page', 'Today']) {
    await expect(initial.getByRole('region', { name: scope })).toContainText('0 tokens');
    await expect(initial.getByRole('region', { name: scope })).toContainText('Model requests 0');
  }
  await initial.close();
  const options = await settings(extension);
  await expect(options.getByLabel('Local translation cache')).toBeChecked();
  await expect(options.getByText('7 days · 100 MB')).toBeVisible();
  options.once('dialog', dialog => dialog.accept());
  await options.getByRole('button', { name: 'Clear cache' }).press('Enter');
  await expect(options.getByText('Cache cleared.')).toBeVisible();
  await options.getByLabel('Paragraphs per batch').fill('1');
  await options.getByLabel('Paragraphs per batch').press('Enter');
  await expect(options.getByText('Batch settings saved')).toBeVisible();

  // Leave less free space than either preference needs in this isolated profile.
  const remaining = await options.evaluate(async () => {
    const local = chrome.storage.local;
    const space = local.QUOTA_BYTES - await local.getBytesInUse(null);
    await local.set({ quotaFixture: 'x'.repeat(space - 20) });
    return local.QUOTA_BYTES - await local.getBytesInUse(null);
  });
  expect(remaining).toBeLessThan(10);
  const limit = options.getByLabel('Tokens per page');
  const daily = options.getByLabel('Limit each day');
  await daily.press('Space');
  await limit.fill('9');
  await limit.press('Enter');
  await expect(options.getByRole('alert')).toHaveText('Could not save token limits. Try again.');
  await expect(limit).toHaveValue('9');
  await expect(daily).not.toBeChecked();
  await options.evaluate(() => chrome.storage.local.remove('quotaFixture'));
  const unchanged = await extension.openPopup(article);
  await expect(unchanged.getByRole('region', { name: 'This page' })).toContainText('Limit 50000');
  await expect(unchanged.getByRole('region', { name: 'Today' })).toContainText('Limit 200000');
  await unchanged.close();
  await limit.fill('1');
  await limit.press('Enter');
  await expect(options.getByText('Token limits saved')).toBeVisible();
  await extension.restart();
  const reopened = await settings(extension);
  await expect(reopened.getByLabel('Tokens per page')).toHaveValue('1');
  await expect(reopened.getByLabel('Limit each day')).not.toBeChecked();
  await expect(reopened.getByLabel('Paragraphs per batch')).toHaveValue('1');
  const reader = extension.context.pages()[0]!;
  await reader.route('https://reader.test/**', route => route.fulfill({ contentType: 'text/html', body }));
  await reader.goto('https://reader.test/second');
  const sent: string[] = [];
  extension.mockModel(serial.model.baseUrl, async request => {
    const { id, text } = singleParagraph((await translationRequest(request)).paragraphs);
    sent.push(text);
    const content = JSON.stringify({ translations: [{ id, text: '译' + text }] });
    return Response.json({ usage: { total_tokens: 17 }, choices: [{ message: { content } }] });
  });
  const panel = await extension.openPopup(reader);
  await expect(panel.getByRole('region', { name: 'This page' })).toContainText('Limit 1 · Available 1');
  await expect(panel.getByRole('region', { name: 'Today' })).toContainText('Limit off');
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await expect(panel.getByRole('heading', { name: 'Paused' })).toBeVisible();
  expect(extension.requests.filter(item => item.startsWith('POST'))).toEqual([]);
  await panel.close();

  await reopened.getByLabel('Tokens per page').fill('18000');
  await reopened.getByLabel('Tokens per page').press('Enter');
  await expect(reopened.getByText('Token limits saved')).toBeVisible();
  const resumed = await extension.openPopup(reader);
  await expect(resumed.getByRole('region', { name: 'This page' })).toContainText('Limit 18000');
  expect(sent).toEqual([]);
  await resumed.getByRole('button', { name: 'Resume' }).click();
  await expect(resumed.getByText('2 completed')).toBeVisible();
  await resumed.close();
  await expect(reopened.getByText(/2 entries ·/)).toBeVisible();
  const today = reopened.getByRole('region', { name: 'Today' });
  await expect(today).toContainText('34 tokens');
  await reopened.getByRole('button', { name: 'Restore token defaults' }).press('Enter');
  await expect(today).toContainText('Limit 200000 · Available 199966');
  await reopened.getByRole('button', { name: 'Restore batch defaults' }).press('Enter');
  await expect(reopened.getByLabel('Paragraphs per batch')).toHaveValue('10');
  await reopened.reload();
  await expect(reopened.getByText(/2 entries ·/)).toBeVisible();
  await expect(today).toContainText('34 tokens');
  expect(sent).toEqual(['First example.', 'Second example.']);
});

test('D04 · a late panel summary cannot replace a new daily limit from another window', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Read this.</p>');
  const options = await settings(extension);
  await options.evaluate(async () => {
    const tab = await chrome.tabs.getCurrent();
    await chrome.windows.create({ tabId: tab!.id });
  });
  const panel = await extension.openPopup(article);
  const today = panel.getByRole('region', { name: 'Today' });
  await expect(today).toContainText('Limit 200000');
  // Delay only the delivery of the next real snapshot, after the browser received it.
  const pending = await panel.evaluateHandle(() => {
    const runtime = chrome.runtime;
    const send = runtime.sendMessage.bind(runtime);
    const gate = { held: false, release() {} };
    Object.assign(runtime, { async sendMessage(message: { type: string }) {
      if (message.type !== 'usage.read') return send(message);
      runtime.sendMessage = send;
      const reply = await send(message);
      await new Promise<void>(resolve => {
        gate.held = true;
        gate.release = resolve;
      });
      return reply;
    } });
    window.dispatchEvent(new Event('focus'));
    return gate;
  });
  await expect.poll(() => pending.evaluate(gate => gate.held)).toBe(true);
  await options.getByLabel('Tokens per day').fill('24000');
  await options.getByLabel('Tokens per day').press('Enter');
  await expect(options.getByText('Token limits saved')).toBeVisible();
  await expect(today).toContainText('Limit 24000');
  await pending.evaluate(async gate => {
    gate.release();
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
  });
  await expect(today).toContainText('Limit 24000');
  await panel.close();
  const reopened = await extension.openPopup(article);
  await expect(reopened.getByRole('region', { name: 'Today' })).toContainText('Limit 24000');
  expect(extension.requests.filter(item => item.startsWith('POST'))).toEqual([]);
});

test('D03 · Chinese keyboard corrections identify the unit in light, dark and system themes', async ({ extension }) => {
  const options = await settings(extension);
  await options.getByRole('link', { name: 'Preferences' }).press('Enter');
  await options.getByLabel('Interface language').selectOption('zh-CN');
  for (const [theme, field, unit, value, saved] of [
    ['浅色', '每批 Unicode 码点数', /单位为 Unicode 码点/, '120', '已保存批量设置'],
    ['深色', '云端并发数', /单位为路/, '2', '已保存并发设置'],
    ['跟随系统', '每日 Token 数', /单位为 Token/, '30000', '已保存额度设置'],
  ] as const) {
    await options.getByRole('radio', { name: theme }).press('Space');
    await expect(options.getByRole('radio', { name: theme })).toBeChecked();
    await options.getByRole('link', { name: '用量与性能' }).press('Enter');
    const input = options.getByLabel(field);
    await input.fill('0');
    await input.press('Enter');
    await expect(input).toBeFocused();
    await expect(input).toHaveAccessibleDescription(unit);
    await input.fill(value);
    await input.press('Enter');
    await expect(options.getByText(saved)).toBeVisible();
    await expect(options.getByRole('alert')).toHaveCount(0);
    await options.getByRole('link', { name: '偏好设置' }).press('Enter');
  }
  await options.getByRole('link', { name: '用量与性能' }).press('Enter');
  await expect(options.getByLabel('每批 Unicode 码点数')).toHaveValue('120');
  await expect(options.getByLabel('云端并发数')).toHaveValue('2');
  await expect(options.getByLabel('每日 Token 数')).toHaveValue('30000');
  expect(extension.requests).toEqual([]);
});

test('D04 · simultaneous saves of the same field accept one draft and preserve the other for review', async ({ extension }) => {
  const windows = await twoWindows(extension);
  const values = ['2', '7'] as const;
  for (const [index, page] of windows.entries()) await page.getByLabel('Local requests').fill(values[index]!);
  await Promise.all(windows.map(page => page.getByLabel('Local requests').press('Enter')));
  const saved = await Promise.all(windows.map(async page => {
    const accepted = page.getByText('Concurrency settings saved');
    await expect(accepted.or(page.getByRole('alert'))).toBeVisible();
    return accepted.isVisible();
  }));
  expect(saved.filter(Boolean)).toHaveLength(1);
  const loser = windows[saved[0] ? 1 : 0];
  await expect(loser.getByRole('alert')).toContainText('changed in another window');
  await expect(loser.getByLabel('Local requests')).toHaveValue(saved[0] ? '7' : '2');
  await loser.getByRole('button', { name: 'Reload saved values' }).press('Enter');
  await expect(loser.getByLabel('Local requests')).toHaveValue(saved[0] ? '2' : '7');
  expect(extension.requests).toEqual([]);
});

test('D01/D30 · readers can check reservation and settlement estimates before the first request', async ({ extension }) => {
  const page = await settings(extension);
  await expect(page.getByText(/full message array.*UTF-8 bytes.*divide by 3.*round up/i)).toBeVisible();
  await expect(page.getByText(/same amount for output.*raw model output/i)).toBeVisible();
  await page.getByRole('link', { name: 'Preferences' }).click();
  await page.getByLabel('Interface language').selectOption('zh-CN');
  await page.getByRole('link', { name: '用量与性能' }).click();
  await expect(page.getByText(/完整消息数组.*UTF-8 字节数.*除以 3.*向上取整/)).toBeVisible();
  await expect(page.getByText(/输出预留相同数量.*模型原始输出/)).toBeVisible();
  expect(extension.requests).toEqual([]);
});
