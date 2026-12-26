import type { Page } from '@playwright/test';
import { expect } from './extension';

export async function addPrompt(settings: Page, name: string, body: string) {
  await settings.getByRole('button', { name: 'Add prompt' }).press('Enter');
  const field = settings.getByLabel('Prompt name');
  await expect(field).toBeFocused();
  await field.fill(name);
  await settings.getByLabel('Prompt text').fill(body);
  await settings.getByRole('button', { name: 'Save prompt' }).press('Enter');
  await expect(settings.getByRole('status')).toHaveText('Prompt saved');
}
