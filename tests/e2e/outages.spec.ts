import { expect, test } from './extension';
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
