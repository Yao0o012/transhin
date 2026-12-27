import { expect, test } from './extension';

test('D03 · a reader can set cloud and local slots independently by keyboard and restore defaults after restart', async ({ extension }) => {
  const settings = extension.context.pages()[0]!;
  const url = `chrome-extension://${extension.id}/options.html#usage`;
  await settings.goto(url);
  await settings.emulateMedia({ colorScheme: 'dark' });
  const cloud = settings.getByLabel('Cloud requests');
  const local = settings.getByLabel('Local requests');
  await expect(cloud).toHaveValue('3');
  await expect(local).toHaveValue('1');
  await cloud.fill('1');
  await cloud.press('Tab');
  await expect(local).toBeFocused();
  await local.fill('8');
  await local.press('Enter');
  await expect(settings.getByText('Concurrency settings saved')).toBeVisible();
  await settings.getByRole('link', { name: 'Preferences' }).click();
  await settings.getByLabel('Interface language').selectOption('zh-CN');
  await settings.getByRole('link', { name: '用量与性能' }).click();
  await expect(settings.getByLabel('云端并发数')).toHaveValue('1');
  await expect(settings.getByLabel('本机并发数')).toHaveValue('8');
  await settings.getByLabel('云端并发数').fill('6');
  await settings.getByRole('button', { name: '保存并发设置' }).press('Enter');
  await expect(settings.getByText('已保存并发设置')).toBeVisible();
  await extension.restart();
  const reopened = extension.context.pages()[0]!;
  await reopened.goto(url);
  await expect(reopened.getByLabel('云端并发数')).toHaveValue('6');
  await expect(reopened.getByLabel('本机并发数')).toHaveValue('8');
  await reopened.getByRole('button', { name: '恢复默认并发数' }).press('Enter');
  await expect(reopened.getByText('已保存并发设置')).toBeVisible();
  await reopened.reload();
  await expect(reopened.getByLabel('云端并发数')).toHaveValue('3');
  await expect(reopened.getByLabel('本机并发数')).toHaveValue('1');
  expect(extension.requests).toEqual([]);
});

test('D03 · invalid concurrency values focus the field and keep the last saved limits', async ({ extension }) => {
  const settings = extension.context.pages()[0]!;
  await settings.goto(`chrome-extension://${extension.id}/options.html#usage`);
  const cloud = settings.getByLabel('Cloud requests');
  const local = settings.getByLabel('Local requests');
  await cloud.fill('8');
  await local.fill('2');
  await local.press('Enter');
  await expect(settings.getByText('Concurrency settings saved')).toBeVisible();
  for (const field of [cloud, local]) {
    for (const value of ['', '0', '-1', '1.5', '9', '9007199254740992']) {
      await field.fill(value);
      await settings.getByRole('button', { name: 'Save concurrency settings' }).press('Enter');
      await expect(field).toBeFocused();
      await expect(settings.getByRole('alert')).toHaveText('Enter a whole number of concurrent requests from 1 to 8.');
      await expect(field).toHaveValue(value);
      await settings.reload();
      await expect(cloud).toHaveValue('8');
      await expect(local).toHaveValue('2');
    }
  }
  await settings.getByRole('link', { name: 'Preferences' }).click();
  await settings.getByLabel('Interface language').selectOption('zh-CN');
  await settings.getByRole('link', { name: '用量与性能' }).click();
  await settings.getByLabel('本机并发数').fill('0');
  await settings.getByRole('button', { name: '保存并发设置' }).click();
  await expect(settings.getByRole('alert')).toHaveText('请输入 1 到 8 之间的整数，单位为路。');
  await settings.getByRole('button', { name: '恢复默认并发数' }).click();
  await expect(settings.getByRole('alert')).toHaveCount(0);
  await expect(settings.getByLabel('本机并发数')).toHaveValue('1');
  expect(extension.requests).toEqual([]);
});
