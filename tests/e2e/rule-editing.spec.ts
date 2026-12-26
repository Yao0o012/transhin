import type { Page } from '@playwright/test';
import { expect, test, type Extension } from './extension';
import { addPrompt } from './prompts';

async function settings(extension: Extension, section: 'prompts' | 'glossary') {
  const page = await extension.context.newPage();
  await page.goto('chrome-extension://' + extension.id + '/options.html#' + section);
  return page;
}

function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true });
}

test('C06 · concurrent prompt edits preserve both records and the renamed default', async ({ extension }) => {
  const first = await settings(extension, 'prompts');
  await addPrompt(first, 'Manual', 'Keep names.');
  await addPrompt(first, 'Paper', 'Use citations.');
  await first.getByRole('listitem').filter({ hasText: 'Manual' }).getByRole('button', { name: 'Set as default' }).click();
  await expect(first.getByRole('status')).toHaveText('Default updated');
  const second = await settings(extension, 'prompts');
  await button(first, 'Edit Manual').click();
  await button(second, 'Edit Paper').click();
  await first.getByLabel('Prompt name').fill('Guide');
  await second.getByLabel('Prompt text').fill('Preserve footnotes.');
  await Promise.all([first, second].map(page => button(page, 'Save prompt').click()));

  async function check(page: Page) {
    const rows = page.getByRole('listitem');
    await expect(rows).toHaveCount(2);
    await expect(rows.filter({ hasText: 'Guide' })).toContainText('Keep names.');
    await expect(rows.filter({ hasText: 'Guide' }).getByText('Default', { exact: true })).toBeVisible();
    await expect(rows.filter({ hasText: 'Paper' })).toContainText('Preserve footnotes.');
  }
  for (const page of [first, second]) {
    await expect(page.getByRole('status')).toHaveText('Prompt saved');
    await check(page);
  }
  await extension.restart();
  await check(await settings(extension, 'prompts'));
  expect(extension.requests).toEqual([]);
});

async function addTerm(page: Page, target: string, translation: string) {
  await button(page, 'Add term').click();
  await page.getByLabel('Source term').fill('worker');
  await page.getByLabel('Target language').selectOption(target);
  await page.getByLabel('Preferred translation').fill(translation);
  await button(page, 'Save term').click();
  await expect(page.getByRole('status')).toHaveText('Term saved');
}

test('C06 · concurrent edits keep both translations in their own language', async ({ extension }) => {
  const first = await settings(extension, 'glossary');
  await addTerm(first, 'Simplified Chinese', '工人');
  await addTerm(first, 'Japanese', 'ワーカー');
  const second = await settings(extension, 'glossary');
  await button(first, 'Edit worker Simplified Chinese').click();
  await button(second, 'Edit worker Japanese').click();
  await first.getByLabel('Preferred translation').fill('工作进程');
  await second.getByLabel('Preferred translation').fill('作業者');
  await Promise.all([first, second].map(page => button(page, 'Save term').click()));

  async function check(page: Page) {
    const rows = page.getByRole('listitem');
    await expect(rows).toHaveCount(2);
    await expect(rows.filter({ hasText: 'Simplified Chinese' })).toContainText('工作进程');
    await expect(rows.filter({ hasText: 'Japanese' })).toContainText('作業者');
  }
  for (const page of [first, second]) {
    await expect(page.getByRole('status')).toHaveText('Term saved');
    await check(page);
  }
  await extension.restart();
  await check(await settings(extension, 'glossary'));
  expect(extension.requests).toEqual([]);
});

// Keep both drafts open while Chromium replaces just the extension worker.
async function stopBackground(extension: Extension, page: Page) {
  const session = await extension.context.newCDPSession(page);
  const url = 'chrome-extension://' + extension.id + '/background.js';
  let id = '';
  let status = '';
  session.on('ServiceWorker.workerVersionUpdated', ({ versions }) => {
    for (const version of versions) {
      if (version.scriptURL !== url) continue;
      id = version.versionId;
      status = version.runningStatus;
    }
  });
  await session.send('ServiceWorker.enable');
  await expect.poll(() => status).toBe('running');
  await session.send('ServiceWorker.stopWorker', { versionId: id });
  await expect.poll(() => status).toBe('stopped');
  await session.detach();
}

test('C06 · a stale prompt after worker restart can only be saved separately', async ({ extension }) => {
  const first = await settings(extension, 'prompts');
  await addPrompt(first, 'Paper', 'Keep citations.');
  const second = await settings(extension, 'prompts');
  for (const page of [first, second]) await button(page, 'Edit Paper').click();
  await second.getByLabel('Prompt text').fill('My draft.\nKeep notes.');
  await first.getByLabel('Prompt name').fill('Journal');
  await button(first, 'Save prompt').click();
  await expect(first.getByRole('status')).toHaveText('Prompt saved');
  await stopBackground(extension, first);
  await button(second, 'Save prompt').press('Enter');
  const warning = second.getByRole('alert');
  await expect(warning).toContainText(/prompt.*changed/i);
  await expect(warning).toBeFocused();
  await expect(second.getByLabel('Prompt name')).toHaveValue('Paper');
  await expect(second.getByLabel('Prompt text')).toHaveValue('My draft.\nKeep notes.');
  await expect(second.getByRole('listitem')).toContainText('Journal');
  await button(second, 'Use draft for a new prompt').press('Enter');
  await expect(second.getByLabel('Prompt name')).toBeFocused();
  await expect(second.getByRole('listitem')).toHaveCount(1);
  await button(second, 'Save prompt').press('Enter');
  await expect(second.getByRole('status')).toHaveText('Prompt saved');
  await first.reload();
  const rows = first.getByRole('listitem');
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: 'Journal' })).toContainText('Keep citations.');
  await expect(rows.filter({ hasText: 'Paper' })).toContainText('My draft.');
  expect(extension.requests).toEqual([]);
});

test('C06 · a deleted prompt stays deleted and its Chinese draft remains editable', async ({ extension }) => {
  const first = await settings(extension, 'prompts');
  await addPrompt(first, '手册', '保留条件');
  await button(first, 'Set as default').click();
  await expect(first.getByRole('status')).toHaveText('Default updated');
  await first.getByRole('link', { name: 'Preferences' }).click();
  await first.getByLabel('Interface language').selectOption('zh-CN');
  await first.getByRole('link', { name: '自定义提示词' }).click();
  const second = await settings(extension, 'prompts');
  await button(second, '编辑 手册').click();
  const text = second.getByLabel('提示词正文');
  await text.fill('保留示例');
  first.once('dialog', dialog => dialog.accept());
  await button(first, '删除 手册').click();
  await expect(first.getByRole('status')).toHaveText('已删除提示词');
  await button(second, '保存提示词').press('Enter');
  await expect(second.getByRole('alert')).toContainText('已删除');
  await expect(text).toHaveValue('保留示例');
  await text.press('End');
  await second.keyboard.type(' ABC');
  await expect(text).toHaveValue('保留示例 ABC');
  await button(second, '取消').press('Enter');
  await second.reload();
  await expect(second.getByText('还没有提示词')).toBeVisible();
  await expect(second.getByText('未启用', { exact: true })).toBeVisible();
  expect(extension.requests).toEqual([]);
});

test('C06 · a prompt name taken in another window keeps the draft and identifies the field', async ({ extension }) => {
  const first = await settings(extension, 'prompts');
  const second = await settings(extension, 'prompts');
  await button(second, 'Add prompt').press('Enter');
  const name = second.getByLabel('Prompt name');
  const text = second.getByLabel('Prompt text');
  const save = button(second, 'Save prompt');
  await name.fill('  ');
  await save.press('Enter');
  await expect(name).toBeFocused();
  await expect(name).toHaveAccessibleDescription(/enter a prompt name/i);
  await name.fill(' Notes ');
  await text.fill(' \n ');
  await save.press('Enter');
  await expect(text).toBeFocused();
  await expect(text).toHaveAccessibleDescription(/enter prompt text/i);
  await text.fill('Use short sentences.');
  await addPrompt(first, 'Notes', 'Use simple words.');
  await save.press('Enter');
  await expect(name).toBeFocused();
  await expect(name).toHaveAccessibleDescription(/already exists/i);
  await expect(text).toHaveValue('Use short sentences.');
  await name.fill('Transcript');
  await save.press('Enter');
  await expect(second.getByRole('status')).toHaveText('Prompt saved');
  await first.reload();
  const rows = first.getByRole('listitem');
  await expect(rows.filter({ hasText: 'Notes' })).toContainText('Use simple words.');
  await expect(rows.filter({ hasText: 'Transcript' })).toContainText('Use short sentences.');
  expect(extension.requests).toEqual([]);
});

test('C06 · stale term after worker restart keeps its draft for a different language', async ({ extension }) => {
  const first = await settings(extension, 'glossary');
  await addTerm(first, 'Simplified Chinese', '工人');
  const second = await settings(extension, 'glossary');
  for (const page of [first, second]) await button(page, 'Edit worker Simplified Chinese').click();
  const translation = second.getByLabel('Preferred translation');
  await translation.fill('工作行程');
  await first.getByLabel('Preferred translation').fill('工作进程');
  await button(first, 'Save term').click();
  await expect(first.getByRole('status')).toHaveText('Term saved');
  await stopBackground(extension, first);
  await button(second, 'Save term').press('Enter');
  const warning = second.getByRole('alert');
  await expect(warning).toContainText(/term.*changed/i);
  await expect(warning).toBeFocused();
  await expect(translation).toHaveValue('工作行程');
  await expect(second.getByRole('listitem')).toContainText('工作进程');
  await button(second, 'Use draft for a new term').press('Enter');
  await expect(second.getByLabel('Source term')).toBeFocused();
  await expect(second.getByRole('listitem')).toHaveCount(1);
  await second.getByLabel('Target language').selectOption('Traditional Chinese');
  await button(second, 'Save term').press('Enter');
  await expect(second.getByRole('status')).toHaveText('Term saved');
  await first.reload();
  const rows = first.getByRole('listitem');
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: 'Simplified Chinese' })).toContainText('工作进程');
  await expect(rows.filter({ hasText: 'Traditional Chinese' })).toContainText('工作行程');
  expect(extension.requests).toEqual([]);
});

test('C06 · deleting and recreating a term cannot redirect an old edit', async ({ extension }) => {
  const first = await settings(extension, 'glossary');
  await addTerm(first, 'Japanese', 'ワーカー');
  const second = await settings(extension, 'glossary');
  await button(second, 'Edit worker Japanese').click();
  await second.getByLabel('Preferred translation').fill('従業員');
  first.once('dialog', dialog => dialog.accept());
  await button(first, 'Delete worker Japanese').click();
  await expect(first.getByRole('status')).toHaveText('Term deleted');
  await addTerm(first, 'Japanese', '作業者');
  await button(second, 'Save term').press('Enter');
  await expect(second.getByRole('alert')).toContainText(/term.*deleted/i);
  await expect(second.getByLabel('Preferred translation')).toHaveValue('従業員');
  await button(second, 'Cancel').press('Enter');
  await second.reload();
  await expect(second.getByRole('listitem')).toHaveCount(1);
  await expect(second.getByRole('listitem')).toContainText('作業者');
  expect(extension.requests).toEqual([]);
});

for (const chinese of [false, true]) {
  test(`C06 · ${chinese ? 'Chinese' : 'English'} term validation follows a conflict created in another window`, async ({ extension }) => {
    const first = await settings(extension, 'glossary');
    if (chinese) {
      await first.getByRole('link', { name: 'Preferences' }).click();
      await first.getByLabel('Interface language').selectOption('zh-CN');
      await first.getByRole('link', { name: '用户术语表' }).click();
    }
    const second = await settings(extension, 'glossary');
    const source = chinese ? '原词' : 'Source term';
    const translation = chinese ? '指定译法' : 'Preferred translation';
    const save = chinese ? '保存词条' : 'Save term';
    const term = second.getByLabel(source, { exact: true });
    const value = second.getByLabel(translation, { exact: true });
    for (const page of [first, second]) await button(page, chinese ? '新增词条' : 'Add term').press('Enter');
    await term.fill('  ');
    await button(second, save).press('Enter');
    await expect(term).toBeFocused();
    await expect(term).toHaveAccessibleDescription(chinese ? /请输入原词/ : /enter a source term/i);
    await term.fill('worker');
    await value.fill('   ');
    await button(second, save).press('Enter');
    await expect(value).toBeFocused();
    await expect(value).toHaveAccessibleDescription(chinese ? /请输入指定译法/ : /enter a preferred translation/i);
    await value.fill('工作进程');
    await first.getByLabel(source, { exact: true }).fill('worker');
    await first.getByLabel(chinese ? '始终保留原文' : 'Always keep original').check();
    await button(first, save).press('Enter');
    await expect(first.getByRole('status')).toHaveText(chinese ? '已保存词条' : 'Term saved');
    await expect(second.getByRole('alert')).toContainText(chinese ? '所有目标语言' : 'All languages');
    await button(second, save).press('Enter');
    await expect(term).toBeFocused();
    await expect(term).toHaveAccessibleDescription(chinese ? /相冲突/ : /already exists/i);
    await expect(value).toHaveValue('工作进程');
    await button(second, chinese ? '取消' : 'Cancel').press('Enter');
    await second.reload();
    await expect(second.getByRole('listitem')).toHaveCount(1);
    await expect(second.getByRole('listitem')).toContainText(chinese ? '始终保留原文' : 'Always keep original');
    expect(extension.requests).toEqual([]);
  });
}

// Leave enough room for a small correction, but less than the draft needs.
async function limitStorage(page: Page) {
  const remaining = await page.evaluate(async () => {
    const local = chrome.storage.local;
    const space = local.QUOTA_BYTES - await local.getBytesInUse(null);
    await local.set({ quotaFixture: 'x'.repeat(space - 256) });
    return local.QUOTA_BYTES - await local.getBytesInUse(null);
  });
  expect(remaining).toBeLessThan(256);
}

test('C06 · local quota failure keeps the default prompt, its version and the editable draft', async ({ extension }) => {
  const page = await settings(extension, 'prompts');
  await addPrompt(page, 'Manual', 'Keep names.');
  await button(page, 'Set as default').click();
  await expect(page.getByRole('status')).toHaveText('Default updated');
  await button(page, 'Edit Manual').click();
  await limitStorage(page);
  const draft = 'Keep punctuation.\n'.repeat(40);
  const text = page.getByLabel('Prompt text');
  await text.fill(draft);
  await button(page, 'Save prompt').press('Enter');
  const warning = page.getByRole('alert');
  await expect(warning).toContainText(/save.*storage/i);
  await expect(warning).toBeFocused();
  await expect(page.getByText('Prompt saved', { exact: true })).toHaveCount(0);
  await expect(text).toHaveValue(draft);
  const check = await settings(extension, 'prompts');
  await expect(check.getByRole('listitem')).toContainText('Keep names.');
  await expect(button(check, 'Clear default')).toBeVisible();
  await stopBackground(extension, check);
  await text.fill('Keep punctuation.');
  await button(page, 'Save prompt').press('Enter');
  await expect(page.getByRole('status')).toHaveText('Prompt saved');
  await extension.restart();
  const saved = await settings(extension, 'prompts');
  await expect(saved.getByRole('listitem')).toContainText('Keep punctuation.');
  await expect(button(saved, 'Clear default')).toBeVisible();
  expect(extension.requests).toEqual([]);
});

test('C06 · local quota failure keeps a term in its original language until a corrected save', async ({ extension }) => {
  const page = await settings(extension, 'glossary');
  await addTerm(page, 'Japanese', '作業者');
  await page.getByRole('link', { name: 'Preferences' }).click();
  await page.getByLabel('Interface language').selectOption('zh-CN');
  await page.getByRole('link', { name: '用户术语表' }).click();
  await button(page, '编辑 worker 日语').click();
  await limitStorage(page);
  const draft = '工作进程'.repeat(80);
  const value = page.getByLabel('指定译法', { exact: true });
  await page.getByLabel('目标语言').selectOption('Simplified Chinese');
  await value.fill(draft);
  await button(page, '保存词条').press('Enter');
  const warning = page.getByRole('alert');
  await expect(warning).toContainText(/保存失败.*存储/);
  await expect(warning).toBeFocused();
  await expect(page.getByText('已保存词条', { exact: true })).toHaveCount(0);
  await expect(value).toHaveValue(draft);
  await expect(page.getByLabel('目标语言')).toHaveValue('Simplified Chinese');
  const check = await settings(extension, 'glossary');
  await expect(check.getByRole('listitem')).toContainText('作業者');
  await expect(button(check, '编辑 worker 日语')).toBeVisible();
  await stopBackground(extension, check);
  await value.fill('工作进程');
  await button(page, '保存词条').press('Enter');
  await expect(page.getByRole('status')).toHaveText('已保存词条');
  await extension.restart();
  const saved = await settings(extension, 'glossary');
  await expect(saved.getByRole('listitem')).toHaveCount(1);
  await expect(saved.getByRole('listitem')).toContainText('工作进程');
  await expect(button(saved, '编辑 worker 简体中文')).toBeVisible();
  expect(extension.requests).toEqual([]);
});
