import type { Page } from '@playwright/test';
import { expect, test } from './extension';
import { customModel, openSettings } from './models';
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
      await expect(settings.getByRole('alert')).toContainText('1 to 9007199254740991');
      await expect(field).toHaveValue(value);
      await settings.reload();
      await expect(page).toHaveValue('50000');
      await expect(daily).toHaveValue('200000');
    }
  }
  expect(extension.requests).toEqual([]);
});
