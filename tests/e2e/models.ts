import type { Page } from '@playwright/test';
import { expect, type Extension } from './extension';

export const customModel = {
  name: 'Reading',
  baseUrl: 'https://model.test/proxy/v1',
  apiKey: 'synthetic-reading-key',
  modelId: 'example-chat',
};

export const notes = {
  name: 'Notes',
  baseUrl: 'https://notes.test/v1',
  apiKey: 'synthetic-notes-key',
  modelId: 'notes-chat',
};

export async function openSettings(extension: Extension, article?: Page) {
  const tab = article ?? extension.context.pages()[0]!;
  if (tab.url() === 'about:blank') await tab.goto('data:text/html,<p>Private article.</p>');
  const popup = await extension.openPopup(tab);
  await Promise.all([
    popup.waitForEvent('close'),
    popup.getByRole('button', { name: /Set up a model|Settings/ }).click(),
  ]);
  const settings = () => extension.context.pages().find(page => page.url().includes('/options.html'));
  await expect.poll(() => !!settings()).toBe(true);
  return settings()!;
}

export async function openUsageSettings(extension: Extension) {
  const page = await extension.context.newPage();
  await page.goto('chrome-extension://' + extension.id + '/options.html#usage');
  await expect(page.getByLabel('Local translation cache')).toBeEnabled();
  return page;
}

export async function saveModel(settings: Page, model = customModel) {
  await settings.getByLabel('Display name').fill(model.name);
  await settings.getByLabel('Base URL', { exact: true }).fill(model.baseUrl);
  await settings.getByLabel('API key', { exact: true }).fill(model.apiKey);
  await settings.getByLabel('Model ID', { exact: true }).fill(model.modelId);
  await settings.getByRole('button', { name: 'Save model' }).click();
  await settings.getByText('Model saved', { exact: true }).waitFor();
}
