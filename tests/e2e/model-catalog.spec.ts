import { expect, test } from './extension';
import { customModel, notes, openSettings, saveModel } from './models';

test('A02 · editing one of two saved models keeps sample requests and keys separate', async ({ extension }) => {
  const settings = await openSettings(extension);
  await saveModel(settings);
  await settings.getByRole('button', { name: 'Add model' }).click();
  await saveModel(settings, notes);
  await settings.getByRole('button', { name: 'Edit Reading' }).click();
  await expect(settings.getByLabel('Display name')).toHaveValue('Reading');
  await settings.getByLabel('Display name').fill('Books');
  await settings.getByRole('button', { name: 'Save model' }).click();
  await expect(settings.getByRole('button', { name: 'Edit Books' })).toBeVisible();

  const calls: unknown[] = [];
  for (const url of [customModel.baseUrl, notes.baseUrl]) {
    extension.mockModel(url, async request => {
      calls.push([request.url, request.headers.get('authorization'), (await request.json()).model]);
      return Response.json({ choices: [{ message: { content: '早上好。' } }] });
    });
  }

  const probe = settings.getByRole('button', { name: 'Test translation' });
  await probe.click();
  await extension.answerPermission(true);
  await expect(settings.getByText('早上好。')).toBeVisible();
  await settings.getByRole('button', { name: 'Edit Notes' }).click();
  await expect(settings.getByLabel('Display name')).toHaveValue('Notes');
  await expect(settings.getByText('早上好。')).toHaveCount(0);
  await probe.click();
  await extension.answerPermission(true);
  await expect(settings.getByText('早上好。')).toBeVisible();
  expect(calls).toEqual([
    ['https://model.test/proxy/v1/chat/completions', 'Bearer synthetic-reading-key', 'example-chat'],
    ['https://notes.test/v1/chat/completions', 'Bearer synthetic-notes-key', 'notes-chat'],
  ]);
});

test('A01/A02 · a new default survives a restart without starting a translation', async ({ extension }) => {
  const settings = await openSettings(extension);
  await saveModel(settings);
  await settings.getByRole('button', { name: 'Add model' }).click();
  await saveModel(settings, notes);
  const initial = await extension.openPopup(settings);
  await expect(initial.getByRole('combobox', { name: 'Model' }).locator('option:checked')).toHaveText('Reading');
  await initial.close();

  await settings.getByRole('button', { name: 'Set Notes as default' }).click();
  await expect(settings.getByRole('button', { name: 'Set Reading as default' })).toBeVisible();
  await extension.restart();
  const popup = await extension.openPopup();
  await expect(popup.getByRole('combobox', { name: 'Model' }).locator('option:checked')).toHaveText('Notes');
  await expect(popup.getByText('https://notes.test/v1', { exact: true })).toBeVisible();
  await popup.close();
  const reopened = await openSettings(extension);
  await expect(reopened.getByLabel('Display name')).toHaveValue('Notes');
  await expect(reopened.getByLabel('API key', { exact: true })).toHaveAttribute('placeholder', /•+/);
  await expect(reopened.getByRole('button', { name: 'Edit Reading' })).toBeVisible();
  expect(extension.requests).toEqual([]);
});

test('A02 · deleting the default requires an explicit choice until the last model is removed', async ({ extension }) => {
  const settings = await openSettings(extension);
  await saveModel(settings);
  await settings.getByRole('button', { name: 'Add model' }).click();
  await saveModel(settings, notes);
  settings.on('dialog', dialog => dialog.accept());
  await settings.getByRole('button', { name: 'Delete Reading' }).click();
  await expect(settings.getByText('Choose a default model')).toBeVisible();
  await expect(settings.getByRole('button', { name: 'Edit Reading' })).toHaveCount(0);
  const unselected = await extension.openPopup(settings);
  await expect(unselected.getByText('Choose a default model')).toBeVisible();
  await expect(unselected.getByRole('button', { name: 'Settings' })).toBeVisible();
  await unselected.close();

  await settings.getByRole('button', { name: 'Set Notes as default' }).click();
  await expect(settings.getByText('Choose a default model')).toHaveCount(0);
  const selected = await extension.openPopup(settings);
  await expect(selected.getByRole('combobox', { name: 'Model' }).locator('option:checked')).toHaveText('Notes');
  await selected.close();

  await settings.getByRole('button', { name: 'Delete Notes' }).click();
  await expect(settings.getByLabel('Display name')).toHaveValue('');
  await expect(settings.getByRole('button', { name: 'Test translation' })).toHaveCount(0);
  const empty = await extension.openPopup(settings);
  await expect(empty.getByRole('button', { name: 'Set up a model' })).toBeVisible();
  expect(extension.requests).toEqual([]);
});

test('A02 · concurrent deletion and changing the default both survive reopening', async ({ extension }) => {
  const settings = await openSettings(extension);
  await saveModel(settings);
  await settings.getByRole('button', { name: 'Add model' }).click();
  await saveModel(settings, notes);
  settings.on('dialog', dialog => dialog.accept());
  const remove = settings.getByRole('button', { name: 'Delete Reading' });
  const choose = settings.getByRole('button', { name: 'Set Notes as default' });
  await remove.evaluate((button, other) => {
    (button as HTMLButtonElement).click();
    (other as HTMLButtonElement).click();
  }, await choose.elementHandle());
  await expect(remove).toHaveCount(0);
  await expect(choose).toHaveCount(0);
  await settings.reload();
  await expect(settings.getByLabel('Display name')).toHaveValue('Notes');
  await expect(settings.getByRole('button', { name: 'Edit Reading' })).toHaveCount(0);
});
