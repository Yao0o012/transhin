import type { Page } from '@playwright/test';
import { expect, test } from './extension';
import { customModel, openSettings } from './models';
import { delayPermission } from './worker';
import { selectionArticle } from './selection';
import { openArticle, singleParagraph, translationRequest } from './reading';

function scopes(panel: Page) {
  return ['This page', 'Today'].map(name => panel.getByRole('region', { name, exact: true }));
}

async function saveLimits(settings: Page, page: number, day: number) {
  await settings.getByLabel('Tokens per page').fill(String(page));
  await settings.getByLabel('Tokens per day').fill(String(day));
  await settings.getByRole('button', { name: 'Save token limits' }).click();
  await expect(settings.getByText('Token limits saved')).toBeVisible();
}

test('D33 · the reservation uses the complete wire messages and is replaced once even after lowering a limit', async ({ extension }) => {
  const article = await openArticle(extension, '<p>Use <code>secret-command</code> for this 🙂.</p>');
  const settings = await openSettings(extension, article);
  await settings.getByRole('link', { name: 'Usage and performance' }).click();
  const release = Promise.withResolvers<void>();
  const amounts: number[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const { id } = singleParagraph((await translationRequest(request)).paragraphs);
    const messages = JSON.stringify((await request.json()).messages);
    expect(messages).toContain('[[CODE_0]]');
    expect(messages).not.toContain('secret-command');
    amounts.push(2 * Math.ceil(Buffer.byteLength(messages) / 3));
    await release.promise;
    const content = JSON.stringify({ translations: [{ id, text: '使用 [[CODE_0]]。' }] });
    return Response.json({ usage: { total_tokens: 1020 }, choices: [{ message: { content } }] });
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  try {
    await expect.poll(() => amounts).toHaveLength(1);
    for (const [i, scope] of scopes(panel).entries()) {
      await expect(scope).toContainText('0 tokens');
      await expect(scope).toContainText('Reserved ' + amounts[0]);
      await expect(scope).toContainText('Limit ' + [50000, 200000][i]);
    }
    await panel.close();
    await saveLimits(settings, 1000, 900);
    await expect(settings.getByRole('region', { name: 'Today' })).toContainText('Reserved ' + amounts[0]);
  } finally {
    release.resolve();
  }
  await expect(article.locator('p')).toContainText('使用 secret-command。');
  const next = await extension.openPopup(article);
  for (const [i, scope] of scopes(next).entries()) {
    await expect(scope).toContainText('1020 tokens');
    await expect(scope).toContainText('Unsplit 1020');
    await expect(scope).toContainText('Reserved 0');
    await expect(scope).toContainText('Over by ' + [20, 120][i]);
  }
  expect(amounts).toHaveLength(1);
});

test('D01/D03 · both token limits start enabled and retain their values independently across restarts', async ({ extension }) => {
  const settings = extension.context.pages()[0]!;
  const url = `chrome-extension://${extension.id}/options.html#usage`;
  await settings.goto(url);
  const page = settings.getByLabel('Tokens per page');
  const daily = settings.getByLabel('Tokens per day');
  await expect(page).toHaveValue('50000');
  await expect(daily).toHaveValue('200000');
  await expect(settings.getByLabel('Limit each page')).toBeChecked();
  await expect(settings.getByLabel('Limit each day')).toBeChecked();
  await page.fill('9007199254740991');
  await daily.fill('1');
  await settings.getByLabel('Limit each day').press('Space');
  await settings.getByRole('button', { name: 'Save token limits' }).press('Enter');
  await expect(settings.getByText('Token limits saved')).toBeVisible();
  await settings.getByRole('link', { name: 'Preferences' }).click();
  await settings.getByRole('combobox', { name: 'Interface language' }).selectOption('zh-CN');
  await expect(settings.getByRole('link', { name: '用量与性能' })).toBeVisible();
  await extension.restart();
  const next = extension.context.pages()[0]!;
  await next.goto(url);
  await expect(next.getByLabel('启用单页上限')).toBeChecked();
  await expect(next.getByLabel('启用每日上限')).not.toBeChecked();
  await expect(next.getByLabel('单页 Token 数')).toHaveValue('9007199254740991');
  await expect(next.getByLabel('每日 Token 数')).toHaveValue('1');
  await next.getByRole('button', { name: '恢复默认额度' }).press('Enter');
  await expect(next.getByText('已保存额度设置')).toBeVisible();
  await next.reload();
  await expect(next.getByLabel('启用每日上限')).toBeChecked();
  await expect(next.getByLabel('单页 Token 数')).toHaveValue('50000');
  await expect(next.getByLabel('每日 Token 数')).toHaveValue('200000');
  expect(extension.requests).toEqual([]);
});

test('D03 · only positive safe integers can change the effective token limits', async ({ extension }) => {
  const settings = extension.context.pages()[0]!;
  await settings.goto(`chrome-extension://${extension.id}/options.html#usage`);
  const page = settings.getByLabel('Tokens per page');
  const daily = settings.getByLabel('Tokens per day');
  for (const field of [daily, page]) {
    for (const value of ['', '0', '-1', '1.2', '9007199254740992']) {
      await field.fill(value);
      await settings.getByRole('button', { name: 'Save token limits' }).press('Enter');
      await expect(field).toBeFocused();
      await expect(settings.getByRole('alert')).toHaveText('Enter a whole number of tokens from 1 to 9007199254740991.');
      await expect(field).toHaveValue(value);
      await settings.reload();
      await expect(page).toHaveValue('50000');
      await expect(daily).toHaveValue('200000');
    }
  }
  expect(extension.requests).toEqual([]);
});

test('D36 · an unaffordable group stays pending with both limits identified and no partial reservation', async ({ extension }) => {
  const article = await openArticle(extension, '<p>Keep this.</p><p>And this.</p>');
  const settings = await openSettings(extension, article);
  await settings.getByRole('link', { name: 'Usage and performance' }).click();
  await saveLimits(settings, 1, 2);
  await settings.close();
  const sent: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    sent.push(...(await translationRequest(request)).paragraphs.map(p => p.text));
    return Response.json({ usage: { total_tokens: 9 } });
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(panel.getByRole('heading', { name: 'Paused' })).toBeVisible();
  const reason = panel.getByRole('alert');
  await expect(reason).toContainText('Page and daily limits');
  await expect(reason).toContainText(/Next request needs \d+ tokens/);
  await expect(panel.getByText('2 pending')).toBeVisible();
  await expect(panel.getByText('0 failed')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Resume' })).toBeEnabled();
  for (const [i, scope] of scopes(panel).entries()) {
    await expect(scope).toContainText('0 tokens');
    await expect(scope).toContainText('Reserved 0');
    await expect(scope).toContainText('Available ' + [1, 2][i]);
  }
  const [adjust] = await Promise.all([
    extension.context.waitForEvent('page'),
    panel.getByRole('link', { name: 'Adjust token limits' }).click(),
  ]);
  await expect(adjust.getByLabel('Tokens per page')).toHaveValue('1');
  expect(sent).toEqual([]);
});

test('D33 · resume rechecks each one-token shortfall and sends an unchanged group once at an exact fit', async ({ extension }) => {
  const article = await openArticle(extension, '<p>Try an exact fit.</p><p>Keep the group together.</p>');
  const settings = await openSettings(extension, article);
  await settings.getByRole('link', { name: 'Usage and performance' }).click();
  await saveLimits(settings, 1, 10000);
  const received: number[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const { paragraphs } = await translationRequest(request);
    expect(paragraphs.map(item => item.text)).toEqual(['Try an exact fit.', 'Keep the group together.']);
    received.push(2 * Math.ceil(Buffer.byteLength(JSON.stringify((await request.json()).messages)) / 3));
    const content = JSON.stringify({ translations: paragraphs.map(({ id }) => ({ id, text: '译文。' })) });
    return Response.json({ usage: { total_tokens: 50 }, choices: [{ message: { content } }] });
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  const reason = panel.getByRole('alert');
  await expect(reason).toContainText('Page limit');
  const needed = Number((await reason.innerText()).match(/needs (\d+) tokens/)?.[1]);
  expect(needed).toBeGreaterThan(1);
  await panel.close();

  for (const [page, daily, expected] of [
    [needed, needed - 1, 'Daily limit'],
    [needed - 1, needed, 'Page limit'],
    [needed, needed, ''],
  ] as const) {
    await saveLimits(settings, page, daily);
    const next = await extension.openPopup(article);
    await expect(next.getByText('2 pending')).toBeVisible();
    await next.getByRole('button', { name: 'Resume' }).click();
    if (expected) {
      await expect(next.getByRole('alert')).toContainText(expected);
      await expect(next.getByRole('alert')).toContainText('needs ' + needed + ' tokens');
      for (const scope of scopes(next)) await expect(scope).toContainText('Reserved 0');
      expect(received).toEqual([]);
    } else {
      await expect(next.getByText('2 completed')).toBeVisible();
      await expect(next.getByRole('alert')).toHaveCount(0);
      expect(received).toEqual([needed]);
    }
    await next.close();
  }
});

test('D32/D36 · disabling limits preserves usage, requires confirmation and sends only the latest text', async ({ extension }) => {
  const article = await openArticle(extension, '<p>First.</p>');
  const settings = await openSettings(extension, article);
  await settings.getByRole('link', { name: 'Usage and performance' }).click();
  await saveLimits(settings, 1000, 1000);
  const sent: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const { id, text } = singleParagraph((await translationRequest(request)).paragraphs);
    sent.push(text);
    const content = JSON.stringify({ translations: [{ id, text: '译 ' + text }] });
    return Response.json({ usage: { total_tokens: sent.length === 1 ? 1000 : 50 }, choices: [{ message: { content } }] });
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(panel.getByText('1 completed')).toBeVisible();
  await article.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<p id="draft">Draft.</p>'));
  await expect(panel.getByRole('alert')).toContainText('Page and daily limits');
  await panel.close();
  await settings.bringToFront();
  await settings.getByLabel('Limit each page').uncheck();
  await settings.getByLabel('Limit each day').uncheck();
  await settings.getByRole('button', { name: 'Save token limits' }).click();
  await expect(settings.getByText('Token limits saved')).toBeVisible();
  await article.locator('#draft').evaluate(node => { node.textContent = 'Edited.'; });
  const resume = await extension.openPopup(article);
  await expect(resume.getByText('1 skipped')).toBeVisible();
  await expect(resume.getByText('1 pending')).toBeVisible();
  for (const scope of scopes(resume)) {
    await expect(scope).toContainText('1000 tokens');
    await expect(scope).toContainText('Limit off');
  }
  await expect(resume.getByRole('alert')).toContainText('Resume to check again');
  expect(sent).toEqual(['First.']);
  await resume.getByRole('button', { name: 'Resume' }).click();
  await expect(resume.getByText('2 completed')).toBeVisible();
  for (const scope of scopes(resume)) await expect(scope).toContainText('1050 tokens');
  await resume.close();
  await settings.bringToFront();
  await settings.getByLabel('Limit each page').check();
  await settings.getByRole('button', { name: 'Save token limits' }).click();
  await expect(settings.getByText('Token limits saved')).toBeVisible();
  await article.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<p>One more.</p>'));
  const final = await extension.openPopup(article);
  await expect(final.getByRole('alert')).toContainText('Page limit');
  await expect(scopes(final)[0]!).toContainText('Over by 50');
  await expect(scopes(final)[1]!).toContainText('Limit off');
  await final.getByRole('button', { name: 'Cancel' }).click();
  await expect(final.getByText('1 cancelled')).toBeVisible();
  await expect(final.getByRole('alert')).toHaveCount(0);
  await expect(article.locator('p')).toHaveText(['First.译 First.', 'Edited.译 Edited.', 'One more.']);
  await final.getByRole('button', { name: 'Restore original' }).click();
  await expect(article.locator('p')).toHaveText(['First.', 'Edited.', 'One more.']);
  for (const scope of scopes(final)) await expect(scope).toContainText('1050 tokens');
  expect(sent).toEqual(['First.', 'Edited.']);
});

test('D33 · cancelling during the final permission check refunds both reservations before that check returns', async ({ extension }) => {
  const article = await openArticle(extension, '<p>Cancel before dispatch.</p>');
  const worker = extension.context.serviceWorkers().find(worker => worker.url().includes(extension.id))!;
  // Hold the browser permission reply after making the real Chrome check. The
  // model and both Chrome storage areas remain fully operational.
  await worker.evaluate(() => {
    const contains = chrome.permissions.contains.bind(chrome.permissions);
    const gate = Promise.withResolvers<void>();
    Object.assign(globalThis, { releasePermission: gate.resolve });
    chrome.permissions.contains = (async (permissions: chrome.permissions.Permissions) => {
      const allowed = await contains(permissions);
      const { usageReservations } = await chrome.storage.session.get<{ usageReservations?: unknown[] }>('usageReservations');
      if (usageReservations?.length) await gate.promise;
      return allowed;
    }) as typeof chrome.permissions.contains;
  });
  const sent: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    sent.push(...(await translationRequest(request)).paragraphs.map(p => p.text));
    return Response.json({ usage: { total_tokens: 9 } });
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  try {
    for (const scope of scopes(panel)) {
      await expect(scope).toContainText(/Reserved [1-9]/);
      await expect(scope).toContainText('Model requests 0');
    }
    await panel.getByRole('button', { name: 'Cancel' }).click();
    await expect(panel.getByText('1 cancelled')).toBeVisible();
    for (const scope of scopes(panel)) {
      await expect(scope).toContainText('Reserved 0');
      await expect(scope).toContainText('0 tokens');
      await expect(scope).toContainText('Model requests 0');
    }
  } finally {
    await worker.evaluate(() => (globalThis as typeof globalThis & { releasePermission(): void }).releasePermission());
  }
  await panel.getByRole('button', { name: 'Restore original' }).click();
  await expect(panel.getByRole('button', { name: 'Translate this page' })).toBeVisible();
  expect(sent).toEqual([]);
});

test('D32/D33 · lowering the page limit during permission checks refunds the unsent batch', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Before lowering the page limit.</p>');
  const sent: number[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    sent.push((await translationRequest(request)).paragraphs.length);
    return Response.json({ usage: { total_tokens: 340 } });
  });
  const release = await delayPermission(extension);
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await expect(scopes(panel)[0]!).toContainText(/Reserved [1-9]/);
  await panel.evaluate(() => chrome.storage.local.set({ pageTokenLimit: 1 }));
  await expect(scopes(panel)[0]!).toContainText('Limit 1 · Available 0');
  await release();
  await expect(panel.getByRole('alert')).toContainText('Page limit');
  for (const scope of scopes(panel)) {
    await expect(scope).toContainText('Reserved 0');
    await expect(scope).toContainText('Model requests 0');
  }
  expect(sent).toHaveLength(0);
});
