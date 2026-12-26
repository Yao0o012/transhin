import type { Page } from '@playwright/test';
import { expect } from './extension';

type PreferredTerm = { source: string; translation: string; target?: string };

export async function addTerm(settings: Page, { source, translation, target = 'Simplified Chinese' }: PreferredTerm) {
  await settings.getByRole('button', { name: 'Add term' }).click();
  await settings.getByLabel('Source term').fill(source);
  await settings.getByRole('combobox', { name: 'Target language' }).selectOption(target);
  await settings.getByLabel('Preferred translation').fill(translation);
  await settings.getByRole('button', { name: 'Save term' }).click();
  await expect(settings.getByRole('status')).toHaveText('Term saved');
}
