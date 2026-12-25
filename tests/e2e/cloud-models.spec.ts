import { expect, test } from './extension';
import { customModel, openSettings, saveModel } from './models';

const key = 'synthetic-provider-key';
const translation = { choices: [{ message: { content: '早上好。' }, finish_reason: 'stop' }] };

for (const [provider, base] of [
  ['OpenAI', 'https://api.openai.com/v1'],
  ['DeepSeek', 'https://api.deepseek.com'],
  ['Gemini', 'https://generativelanguage.googleapis.com/v1beta/openai'],
  ['Qwen', 'https://dashscope.aliyuncs.com/compatible-mode/v1'],
] as const) {
  test(`A03 · ${provider} can list and test a model without sending the article`, async ({ extension }) => {
    const settings = await openSettings(extension);
    const requests: unknown[] = [];
    extension.mockModel(base, async req => {
      const body = req.method === 'POST' ? await req.json() : await req.text();
      requests.push([req.method, req.url, req.headers.get('authorization'), body]);
      if (req.method === 'GET') return Response.json({ data: [{ id: 'sample-chat' }] });
      return Response.json(translation);
    });

    await settings.getByLabel('Provider').selectOption({ label: provider });
    await expect(settings.getByLabel('Base URL', { exact: true })).toHaveValue(base);
    await settings.getByLabel('API key', { exact: true }).fill(key);
    expect(extension.requests).toEqual([]);
    await settings.getByRole('button', { name: 'Load models' }).click();
    await extension.answerPermission(true);
    await settings.getByLabel('Available models').selectOption({ label: 'sample-chat' });
    await expect(settings.getByLabel('Model ID', { exact: true })).toHaveValue('sample-chat');
    await settings.getByLabel('Display name').fill('Reading');
    await settings.getByRole('button', { name: 'Save model' }).click();
    await expect(settings.getByText('Model saved', { exact: true })).toBeVisible();
    await expect(settings.getByLabel('Provider')).toHaveValue(provider.toLowerCase());
    expect(requests).toEqual([['GET', base + '/models', 'Bearer ' + key, '']]);

    await settings.getByRole('button', { name: 'Test translation' }).click();
    await expect(settings.getByText('早上好。')).toBeVisible();
    expect(requests).toHaveLength(2);
    expect(requests[1]).toEqual(['POST', base + '/chat/completions', 'Bearer ' + key, {
      model: 'sample-chat', stream: false, messages: [
        { role: 'system', content: 'Translate into Simplified Chinese. Return only the translation.' },
        { role: 'user', content: 'Good morning.' },
      ],
    }]);
  });
}

test('A04 · Qwen workspace uses the paged text catalog on that same host', async ({ extension }) => {
  const settings = await openSettings(extension);
  const host = 'https://example.cn-beijing.maas.aliyuncs.com';
  const catalog = host + '/api/v1/models?capabilities=TG&page_no=';
  extension.mockModel(host, req => {
    const page = new URL(req.url).searchParams.get('page_no');
    const models = page === '1'
      ? Array.from({ length: 20 }, (_, index) => ({ model: 'chat-' + index }))
      : [{ model: 'chat-20' }];
    return Response.json({ success: true, output: { total: 21, page_size: 20, page_no: Number(page), models } });
  });
  await settings.getByLabel('Provider').selectOption({ label: 'Qwen' });
  await settings.getByLabel('Base URL', { exact: true }).fill(host + '/compatible-mode/v1');
  await settings.getByLabel('API key', { exact: true }).fill(key);
  await settings.getByRole('button', { name: 'Load models' }).click();
  await extension.answerPermission(true);
  await settings.getByLabel('Available models').selectOption({ label: 'chat-20' });
  await expect(settings.getByLabel('Model ID', { exact: true })).toHaveValue('chat-20');
  expect(extension.requests).toEqual(['GET ' + catalog + '1&page_size=20', 'GET ' + catalog + '2&page_size=20']);
});

test('A03 · a denied or unavailable list leaves manual model IDs usable', async ({ extension }) => {
  const settings = await openSettings(extension);
  const base = customModel.baseUrl;
  const list = settings.getByRole('button', { name: 'Load models' });
  const alert = settings.getByRole('alert');
  const modelId = settings.getByLabel('Model ID', { exact: true });
  await settings.getByLabel('Display name').fill('Manual');
  await settings.getByLabel('Base URL', { exact: true }).fill(base);
  await settings.getByLabel('API key', { exact: true }).fill(key);
  await modelId.fill('manual-chat');
  await list.click();
  await extension.answerPermission(false);
  await expect(alert).toContainText('Allow access');
  expect(extension.requests).toEqual([]);

  extension.mockModel(base, () => Response.json({ error: { message: key } }, { status: 403 }));
  await list.click();
  await extension.answerPermission(true);
  await expect(alert).toContainText('API key');
  await expect(settings.locator('body')).not.toContainText(key);
  extension.mockModel(base, () => Response.json({ data: [] }));
  await list.click();
  await expect(alert).toContainText('No models');
  extension.mockModel(base, () => Response.json({ error: 'unavailable' }, { status: 503 }));
  await list.click();
  await expect(alert).toContainText(/enter a model ID manually/i);
  await expect(modelId).toHaveValue('manual-chat');
  await modelId.fill('manual-chat-v2');
  await settings.getByRole('button', { name: 'Save model' }).click();
  extension.mockModel(base, async req => (await req.json()).model === 'manual-chat-v2'
    ? Response.json(translation) : Response.json({}, { status: 400 }));
  await settings.getByRole('button', { name: 'Test translation' }).click();
  await expect(settings.getByText('早上好。')).toBeVisible();
  expect(extension.requests).toEqual([
    'GET ' + base + '/models', 'GET ' + base + '/models', 'GET ' + base + '/models',
    'POST ' + base + '/chat/completions',
  ]);
});

test('A03 · a readable list does not confirm translation access', async ({ extension }) => {
  const settings = await openSettings(extension);
  await saveModel(settings);
  const { apiKey, baseUrl, modelId } = customModel;
  extension.mockModel(baseUrl, req => {
    if (req.method === 'GET' && req.headers.get('authorization') === 'Bearer ' + apiKey) {
      return Response.json({ data: [{ id: modelId }, { id: modelId }, { id: apiKey }, {}, { id: '' }] });
    }
    return Response.json({ error: { message: apiKey } }, { status: 403 });
  });
  await settings.getByRole('button', { name: 'Load models' }).click();
  await extension.answerPermission(true);
  const available = settings.getByLabel('Available models');
  await expect(available.getByRole('option', { name: modelId })).toHaveCount(1);
  await expect(settings.locator('body')).not.toContainText(apiKey);
  await expect(settings.getByText(/test translation separately/i)).toBeVisible();
  expect(extension.requests).toEqual(['GET ' + baseUrl + '/models']);
  await settings.getByRole('button', { name: 'Test translation' }).click();
  await expect(settings.getByRole('alert')).toContainText('Check your API key');
  await expect(settings.locator('body')).not.toContainText(apiKey);
});

test('A02 · switching providers discards credentials even when the address is unchanged', async ({ extension }) => {
  const settings = await openSettings(extension);
  const baseUrl = 'https://api.openai.com/v1';
  await saveModel(settings, { ...customModel, baseUrl });
  const input = settings.getByLabel('API key', { exact: true });
  await input.fill('replacement-custom-key');
  await settings.getByLabel('Provider').selectOption({ label: 'OpenAI' });
  await expect(input).toHaveValue('');
  await expect(settings.getByText('Enter the key again for this provider.', { exact: true })).toBeVisible();
  await expect(settings.getByLabel('Model ID', { exact: true })).toHaveValue('');
  const list = settings.getByRole('button', { name: 'Load models' });
  await list.click();
  await expect(input).toBeFocused();
  expect(extension.requests).toEqual([]);

  const auth: (string | null)[] = [];
  extension.mockModel(baseUrl, req => {
    auth.push(req.headers.get('authorization'));
    return Response.json({ data: [{ id: 'new-chat' }] });
  });
  await input.fill(key);
  await list.click();
  await extension.answerPermission(true);
  await expect(settings.getByLabel('Available models')).toBeVisible();
  await settings.getByLabel('Provider').selectOption({ label: 'Gemini' });
  await expect(settings.getByLabel('Available models')).toHaveCount(0);
  await expect(input).toHaveValue('');
  expect(auth).toEqual(['Bearer ' + key]);
  expect(extension.requests).toEqual(['GET ' + baseUrl + '/models']);
});
