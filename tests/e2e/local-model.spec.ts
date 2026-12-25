import { expect, test } from './extension';
import { openSettings, saveModel } from './models';

const ollama = {
  name: 'Ollama',
  baseUrl: 'http://localhost:11434/v1',
  apiKey: '',
  modelId: 'local-chat:latest',
};

test('A04 · loading a local model list does not reuse the saved cloud key', async ({ extension }) => {
  const settings = await openSettings(extension);
  await saveModel(settings);
  const requests: unknown[] = [];
  extension.mockModel(ollama.baseUrl, request => {
    requests.push([request.method, request.url, request.headers.get('authorization')]);
    return Response.json({ data: [{ id: 'local-chat:latest' }] });
  });
  await settings.getByLabel('Base URL', { exact: true }).fill(ollama.baseUrl);
  await settings.getByRole('button', { name: 'Load models' }).click();
  await extension.answerPermission(true);
  await expect(settings.getByLabel('Available models')).toContainText('local-chat:latest');
  expect(requests).toEqual([['GET', 'http://localhost:11434/v1/models', null]]);
});

test('A04 · changing the local port requires a fresh key if the new service asks for one', async ({ extension }) => {
  const settings = await openSettings(extension);
  await saveModel(settings, {
    name: 'LM Studio', baseUrl: 'http://127.0.0.1:1234/v1',
    modelId: 'local-chat', apiKey: 'first-local-key',
  });
  const second = 'http://127.0.0.1:4321/v1';
  const authorization: (string | null)[] = [];
  extension.mockModel(second, request => {
    const key = request.headers.get('authorization');
    authorization.push(key);
    if (!key) return Response.json({ error: { message: 'Authentication required' } }, { status: 401 });
    return Response.json({ choices: [{ message: { content: '早安。' } }] });
  });
  await settings.getByLabel('Base URL', { exact: true }).fill(second);
  await expect(settings.getByText(/Enter the key again/)).toBeVisible();
  const save = settings.getByRole('button', { name: 'Save model' });
  const probe = settings.getByRole('button', { name: 'Test translation' });
  await save.click();
  await probe.click();
  await extension.answerPermission(true);
  await expect(settings.getByRole('alert')).toContainText(/Enter an API key/);
  expect(authorization).toEqual([null]);
  await settings.getByLabel('API key', { exact: true }).fill('second-local-key');
  await save.click();
  await probe.click();
  await expect(settings.getByText('早安。')).toBeVisible();
  expect(authorization).toEqual([null, 'Bearer second-local-key']);
  expect(extension.requests).toEqual([
    'POST http://127.0.0.1:4321/v1/chat/completions',
    'POST http://127.0.0.1:4321/v1/chat/completions',
  ]);
});

test('A03 · a saved local model tests the sample without an Authorization header', async ({ extension }) => {
  const first = await openSettings(extension);
  await saveModel(first, ollama);
  await extension.restart();
  const settings = await openSettings(extension);
  await expect(settings.getByText(ollama.baseUrl, { exact: true })).toBeVisible();
  await expect(settings.getByText(/optional for local services/i)).toBeVisible();
  expect(extension.requests).toEqual([]);
  const samples: unknown[] = [];
  extension.mockModel(ollama.baseUrl, async request => {
    const { model, messages } = await request.json();
    samples.push([request.url, request.headers.get('authorization'), model, messages.at(-1)]);
    return Response.json({ choices: [{ message: { content: '早上好。' } }] });
  });
  await settings.getByRole('button', { name: 'Test translation' }).click();
  await extension.answerPermission(true);
  await expect(settings.getByText('早上好。')).toBeVisible();
  expect(samples).toEqual([[
    'http://localhost:11434/v1/chat/completions', null, 'local-chat:latest',
    { role: 'user', content: 'Good morning.' },
  ]]);
});

test('A04 · a disconnected local server never falls back to the cloud default', async ({ extension }) => {
  const settings = await openSettings(extension);
  await saveModel(settings);
  await settings.getByRole('button', { name: 'Add model' }).click();
  const baseUrl = 'http://[::1]:11434/v1';
  await saveModel(settings, { ...ollama, baseUrl });
  extension.mockModel(baseUrl, () => Response.error());
  await settings.getByRole('button', { name: 'Test translation' }).click();
  await extension.answerPermission(true);
  await expect(settings.getByRole('alert')).toContainText(/local server/);
  expect(extension.requests).toEqual(['POST http://[::1]:11434/v1/chat/completions']);
});
