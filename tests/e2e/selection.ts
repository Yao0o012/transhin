import type { Page } from '@playwright/test';
import { expect, type Extension } from './extension';
import { customModel, openSettings, saveModel } from './models';
import { completion, modelInput, type TranslationRequest } from './reading';

export async function allowModel(extension: Extension, settings: Page, model = customModel) {
  extension.mockModel(model.baseUrl, () => Response.json({ data: [{ id: model.modelId }] }));
  await settings.getByRole('button', { name: 'Load models' }).click();
  await extension.answerPermission(true);
  await expect(settings.getByText(/Models loaded/)).toBeVisible();
}

export async function selectionArticle(extension: Extension, html: string, model = customModel) {
  const article = extension.context.pages()[0]!;
  const settings = await openSettings(extension);
  await saveModel(settings, model);
  await allowModel(extension, settings, model);
  await settings.close();
  await article.route('https://reader.test/**', route => route.fulfill({ contentType: 'text/html', body: html }));
  await article.goto('https://reader.test/article?private-token');
  const popup = await extension.openPopup(article);
  await expect(popup.getByRole('button', { name: 'Translate this page' })).toBeEnabled();
  await popup.close();
  return article;
}

export function selectionButton(article: Page) {
  return article.getByRole('button', { name: 'Translate selection' });
}

export async function openSelection(extension: Extension, article: Page, selector: string, shortcut = false) {
  await article.bringToFront();
  await article.locator(selector).selectText();
  if (shortcut) await extension.shortcut('U');
  else await selectionButton(article).click();
  return article.getByRole('dialog');
}

export async function closeSelection(article: Page) {
  await article.keyboard.press('Escape');
  await expect(article.getByRole('dialog')).toHaveCount(0);
  await article.mouse.click(2, 2);
}

export type SelectionInput = { id: string; mode: string; text: string; target: string; sentence?: string };

export function selectionRequest(request: Request) {
  return modelInput<SelectionInput>(request);
}

export function readingRequest(request: Request) {
  return modelInput<SelectionInput | TranslationRequest>(request);
}

export function selectionResult({ id, mode }: SelectionInput, text: string) {
  return completion(JSON.stringify({ id, mode, text }));
}
