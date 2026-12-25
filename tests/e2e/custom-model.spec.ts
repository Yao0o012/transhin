import { expect, test } from './extension';
import { customModel, openSettings, saveModel } from './models';

test('A02 · saving a model selects it in the panel without sending a request', async ({ extension }) => {
  const settings = await openSettings(extension);
  await expect(settings.getByLabel('API key', { exact: true })).toHaveAttribute('type', 'password');
  await expect(settings.getByText(/unencrypted/)).toBeVisible();
  await saveModel(settings);
  const popup = await extension.openPopup(settings);
  await expect(popup.getByRole('combobox', { name: 'Model' }).locator('option:checked')).toHaveText(customModel.name);
  await expect(popup.locator('body')).not.toContainText(customModel.apiKey);
  expect(extension.requests).toEqual([]);
});

test('A03 · after restart, only a requested test sends the fixed sample with saved credentials', async ({ extension }) => {
  const first = await openSettings(extension);
  await saveModel(first);
  await extension.restart();
  const settings = await openSettings(extension);
  await expect(settings.getByLabel('Display name')).toHaveValue(customModel.name);
  await expect(settings.getByLabel('API key', { exact: true })).toHaveAttribute('placeholder', /•+/);
  await expect(settings.getByText(/may charge/)).toBeVisible();
  await expect(settings.getByText(customModel.baseUrl, { exact: true })).toBeVisible();
  const calls: unknown[] = [];
  extension.mockModel(customModel.baseUrl, async req => {
    calls.push([req.method, req.url, req.headers.get('authorization'), await req.json()]);
    return Response.json({ choices: [{ message: { role: 'assistant', content: '早上好。' }, finish_reason: 'stop' }] });
  });
  expect(extension.requests).toEqual([]);
  await settings.getByRole('button', { name: 'Test translation' }).click();
  await extension.answerPermission(true);
  await expect(settings.getByText('早上好。')).toBeVisible();
  expect(calls).toEqual([['POST', 'https://model.test/proxy/v1/chat/completions', 'Bearer synthetic-reading-key', {
    model: 'example-chat',
    stream: false,
    messages: [
      { role: 'system', content: 'Translate into Simplified Chinese. Return only the translation.' },
      { role: 'user', content: 'Good morning.' },
    ],
  }]]);
});

test('A02 · changing the destination clears even a newly typed key and requires reconfirmation', async ({ extension }) => {
  const settings = await openSettings(extension);
  await saveModel(settings);
  const key = settings.getByLabel('API key', { exact: true });
  await key.fill('replacement-for-first-service');
  await settings.getByLabel('Base URL', { exact: true }).fill('https://second.test/v2');
  await expect(key).toHaveValue('');
  await expect(settings.getByText(/Enter the key again/)).toBeVisible();
  await expect(settings.getByRole('button', { name: 'Test translation' })).toBeDisabled();
  await settings.getByRole('button', { name: 'Save model' }).click();
  expect(extension.requests).toEqual([]);
  await key.fill('another-synthetic-key');
  await settings.getByRole('button', { name: 'Save model' }).click();
  await expect(settings.getByText('https://second.test/v2', { exact: true })).toBeVisible();
  const authorization: (string | null)[] = [];
  extension.mockModel('https://second.test', req => {
    authorization.push(req.headers.get('authorization'));
    return Response.json({ choices: [{ message: { content: '早上好。' } }] });
  });
  await settings.getByRole('button', { name: 'Test translation' }).click();
  await extension.answerPermission(true);
  await expect(settings.getByText('早上好。')).toBeVisible();
  expect(authorization).toEqual(['Bearer another-synthetic-key']);
});

test('A04 · denying access blocks all traffic and retrying hides service error details', async ({ extension }) => {
  const settings = await openSettings(extension);
  await saveModel(settings);
  const probe = settings.getByRole('button', { name: 'Test translation' });
  extension.mockModel(customModel.baseUrl, () =>
    Response.json({ error: { message: 'Bad credential ' + customModel.apiKey } }, { status: 401 }));
  await probe.click();
  await extension.answerPermission(false);
  const alert = settings.getByRole('alert');
  await expect(alert).toContainText(/Allow access to model\.test/);
  expect(extension.requests).toEqual([]);
  await probe.click();
  await extension.answerPermission(true);
  await expect(alert).toContainText(/Check your API key/);
  await expect(settings.locator('body')).not.toContainText(customModel.apiKey);
  expect(extension.requests).toEqual(['POST https://model.test/proxy/v1/chat/completions']);
});

test('A04 · malformed or insecure remote destinations cannot be saved', async ({ extension }) => {
  const settings = await openSettings(extension);
  await settings.getByLabel('Display name').fill(customModel.name);
  await settings.getByLabel('Model ID').fill(customModel.modelId);
  for (const url of ['http://model.test', 'https://user@model.test', 'https://model.test/?q=key', 'https:///model.test']) {
    await settings.getByLabel('Base URL', { exact: true }).fill(url);
    await settings.getByLabel('API key', { exact: true }).fill(customModel.apiKey);
    await settings.getByRole('button', { name: 'Save model' }).click();
    await expect(settings.getByRole('alert')).toContainText('HTTPS');
    await expect(settings.getByRole('button', { name: 'Test translation' })).toHaveCount(0);
  }
  expect(extension.requests).toEqual([]);
});
