import { expect, test } from './extension';
import { openSettings, saveModel } from './models';

const ollama = {
  name: 'Ollama',
  baseUrl: 'http://localhost:11434/v1',
  apiKey: '',
  modelId: 'local-chat:latest',
};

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
