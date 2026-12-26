import type { Page } from '@playwright/test';
import { expect, test, type Extension } from './extension';
import { customModel, notes, openSettings, saveModel } from './models';
import { serial, mockTranslations, openArticle, translated, singleParagraph } from './reading';

async function addModel(extension: Extension, page: Page) {
  const settings = await openSettings(extension, page);
  await settings.getByRole('button', { name: 'Add model' }).click();
  await saveModel(settings, notes);
  return settings;
}

function choices(popup: Page) {
  return {
    model: popup.getByRole('combobox', { name: 'Model' }),
    language: popup.getByRole('combobox', { name: 'Target language' }),
  };
}

test('A01/A02 · each document remembers its choices without changing defaults or making requests', async ({ extension }) => {
  const first = await openArticle(extension, '<p>First article.</p>');
  const settings = await addModel(extension, first);
  await settings.getByRole('link', { name: 'Preferences' }).click();
  await settings.getByRole('combobox', { name: 'Default target language' }).selectOption('French');
  await settings.close();

  const popup = await extension.openPopup(first);
  await expect(choices(popup).language).toHaveValue('French');
  await choices(popup).model.selectOption({ label: notes.name });
  await expect(popup.getByText(notes.baseUrl)).toBeVisible();
  await choices(popup).language.selectOption('Japanese');
  await popup.close();

  const second = await extension.context.newPage();
  await second.route(first.url(), route => route.fulfill({ contentType: 'text/html', body: '<p>Another article.</p>' }));
  await second.goto(first.url());
  const other = await extension.openPopup(second);
  await expect(other.getByText(customModel.baseUrl)).toBeVisible();
  await expect(choices(other).language).toHaveValue('French');
  await choices(other).language.selectOption({ label: 'Custom…' });
  await other.getByRole('textbox', { name: 'Custom language' }).fill(' Dutch ');
  const translate = other.getByRole('button', { name: 'Translate this page' });
  await expect(translate).toBeDisabled();
  await other.getByRole('button', { name: 'Apply' }).click();
  await expect(translate).toBeEnabled();
  await other.close();

  const reopened = await extension.openPopup(first);
  await expect(reopened.getByText(notes.baseUrl)).toBeVisible();
  await expect(choices(reopened).language).toHaveValue('Japanese');
  await reopened.close();
  await first.reload();
  const reset = await extension.openPopup(first);
  await expect(reset.getByText(customModel.baseUrl)).toBeVisible();
  await expect(choices(reset).language).toHaveValue('French');
  await reset.close();

  const custom = await extension.openPopup(second);
  await expect(custom.getByRole('textbox', { name: 'Custom language' })).toHaveValue('Dutch');
  expect(extension.requests.filter(request => request.startsWith('POST'))).toEqual([]);
});

test('A10/A12 · a new model and language replace the old task only after explicit retranslation', async ({ extension }) => {
  const article = await openArticle(extension, '<p>First paragraph.</p><hr><p>Conclusion.</p>');
  const settings = await addModel(extension, article);
  await settings.close();
  const requests: string[][] = [];
  const late = Promise.withResolvers<void>();
  const aborted = Promise.withResolvers<void>();
  for (const url of [customModel.baseUrl, notes.baseUrl]) {
    extension.mockModel(url, async request => {
      const { model, messages } = await request.json();
      const { target, paragraphs } = JSON.parse(messages[1].content);
      const { id, text } = singleParagraph(paragraphs);
      requests.push([request.url, model, target, text]);
      if (target === 'Simplified Chinese' && text === 'Conclusion.') {
        request.signal.addEventListener('abort', () => aborted.resolve());
        await late.promise;
      }
      const translations = [{ id, text: target + ' / ' + text }];
      return translated(translations);
    });
  }
  const initial = await extension.openPopup(article);
  await initial.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect.poll(() => requests.length).toBe(2);
  await choices(initial).model.selectOption({ label: 'Notes' });
  await choices(initial).language.selectOption('Japanese');
  await initial.close();

  const other = await extension.context.newPage();
  await other.route(article.url(), route => route.fulfill({ contentType: 'text/html', body: '<p>Other article.</p>' }));
  await other.goto(article.url());
  const second = await extension.openPopup(other);
  await choices(second).language.selectOption('French');
  await second.getByRole('button', { name: 'Translate this page' }).click();
  await expect(other.getByText('French / Other article.')).toBeVisible();
  await second.close();

  const popup = await extension.openPopup(article);
  await expect(popup.getByText(notes.baseUrl)).toBeVisible();
  await expect(choices(popup).language).toHaveValue('Japanese');
  await expect(article.getByText('Simplified Chinese / First paragraph.')).toBeVisible();
  await expect(popup.getByText(/model\.test.*Simplified Chinese/)).toBeVisible();
  expect(requests).toEqual([
    ['https://model.test/proxy/v1/chat/completions', 'example-chat', 'Simplified Chinese', 'First paragraph.'],
    ['https://model.test/proxy/v1/chat/completions', 'example-chat', 'Simplified Chinese', 'Conclusion.'],
    ['https://model.test/proxy/v1/chat/completions', 'example-chat', 'French', 'Other article.'],
  ]);

  const retranslate = popup.getByRole('button', { name: 'Retranslate' });
  await expect(retranslate).toBeEnabled();
  await retranslate.dblclick();
  await extension.answerPermission(true);
  await aborted.promise;
  await expect(article.getByText('Japanese / Conclusion.')).toBeVisible();
  late.resolve();
  await expect(retranslate).toHaveCount(0);
  await expect(article.getByText('Japanese / First paragraph.')).toBeVisible();
  await expect(article.getByText(/Simplified Chinese/)).toHaveCount(0);
  await popup.getByRole('button', { name: 'Restore original' }).click();
  await expect(article.locator('body')).toHaveText('First paragraph.Conclusion.');
  await expect(choices(popup).language).toHaveValue('Japanese');
  await expect(popup.getByText(notes.baseUrl)).toBeVisible();
  await expect(popup.getByRole('button', { name: 'Translate this page' })).toBeEnabled();
  await expect(other.getByText('French / Other article.')).toBeVisible();
  expect(requests.slice(3)).toEqual([
    ['https://notes.test/v1/chat/completions', 'notes-chat', 'Japanese', 'First paragraph.'],
    ['https://notes.test/v1/chat/completions', 'notes-chat', 'Japanese', 'Conclusion.'],
  ]);
});

test('A12 · a page can still be restored after its only model is deleted', async ({ extension }) => {
  const article = await openArticle(extension, '<p>First paragraph.</p>');
  mockTranslations(extension, ({ paragraphs }) => paragraphs.map(({ id }) => ({ id, text: '第一段。' })));
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(article.getByText('第一段。')).toBeVisible();
  await popup.close();

  const settings = await openSettings(extension, article);
  settings.once('dialog', dialog => dialog.accept());
  await settings.getByRole('button', { name: 'Delete Reading' }).click();
  await expect(settings.getByLabel('Display name')).toHaveValue('');
  await settings.close();

  const reopened = await extension.openPopup(article);
  const restore = reopened.getByRole('button', { name: 'Restore original' });
  await expect(restore).toBeEnabled();
  await restore.click();
  await expect(article.locator('body')).toHaveText('First paragraph.');
  await expect(reopened.getByRole('button', { name: 'Set up a model' })).toBeVisible();
  expect(extension.requests.filter(request => request.startsWith('POST'))).toHaveLength(1);
});

test('A10 · a key change stops the old task before another account can be charged', async ({ extension }) => {
  const article = await serial.openArticle(extension, '<p>First.</p><hr><p>Second.</p>');
  const keys: (string | null)[] = [];
  const gate = Promise.withResolvers<void>();
  serial.mockTranslations(extension, async ({ paragraphs }, request) => {
    keys.push(request.headers.get('authorization'));
    if (keys.length === 1) await gate.promise;
    return paragraphs.map(({ id, text }) => ({ id, text: 'Result ' + text }));
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect.poll(() => keys.length).toBe(1);
  await popup.close();
  const settings = await openSettings(extension, article);
  await saveModel(settings, { ...serial.model, apiKey: 'synthetic-new-key' });
  gate.resolve();
  await settings.close();

  const reopened = await extension.openPopup(article);
  await expect(reopened.getByText('Stopped', { exact: true })).toBeVisible();
  expect(keys).toEqual(['Bearer ' + customModel.apiKey]);
  await reopened.getByRole('button', { name: 'Retranslate' }).click();
  await expect(article.getByText('Result Second.')).toBeVisible();
  expect(keys.slice(1)).toEqual(['Bearer synthetic-new-key', 'Bearer synthetic-new-key']);
});
