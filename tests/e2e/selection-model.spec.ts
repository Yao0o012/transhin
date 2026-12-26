// B08/B09: check settings, toolbar, and real selected text against two simulated HTTP services.
// Native command delivery and translation quality are outside this test.
import type { Page } from '@playwright/test';
import { expect, test, type Extension } from './extension';
import { customModel, notes, openSettings, saveModel } from './models';
import { serial, translated, singleParagraph } from './reading';
import { allowModel, selectionButton, selectionResult } from './selection';

async function configure(extension: Extension, model = customModel) {
  const settings = await openSettings(extension);
  await saveModel(settings, model);
  await allowModel(extension, settings, model);
  await settings.getByRole('button', { name: 'Add model' }).click();
  await saveModel(settings, notes);
  await allowModel(extension, settings, notes);
  return settings;
}

async function advanced(settings: Page) {
  await settings.getByRole('link', { name: 'Advanced' }).click();
  return settings.getByRole('combobox', { name: 'Selection model' });
}

async function article(extension: Extension, page: Page, more = '') {
  await page.route('https://reader.test/**', route => route.fulfill({
    contentType: 'text/html', body: '<p>Selected phrase.</p>' + more,
  }));
  await page.goto('https://reader.test/article');
  return extension.openPopup(page);
}

async function lookup(page: Page) {
  await page.bringToFront();
  await page.getByText('Selected phrase.', { exact: true }).selectText();
  await selectionButton(page).click();
  return page.getByRole('dialog');
}

function receiveSelections(extension: Extension) {
  const sent: string[][] = [];
  for (const url of [customModel.baseUrl, notes.baseUrl]) {
    extension.mockModel(url, async request => {
      const { model, messages } = await request.json();
      const input = JSON.parse(messages[1].content);
      sent.push([request.url, model, request.headers.get('authorization')!, input.target]);
      return selectionResult(input, 'Translation received.');
    });
  }
  return sent;
}

test('B08 · an independent selection model survives restart and uses the custom default target', async ({ extension }) => {
  const settings = await configure(extension);
  await settings.getByRole('link', { name: 'Preferences' }).click();
  await settings.getByRole('combobox', { name: 'Default target language' }).selectOption({ label: 'Custom…' });
  await settings.getByRole('textbox', { name: 'Custom language' }).fill('Icelandic');
  await settings.getByRole('button', { name: 'Apply' }).click();
  const picker = await advanced(settings);
  await expect(picker.locator('option:checked')).toHaveText('Share with page translation');
  await picker.selectOption({ label: notes.name });
  await extension.restart();

  // Re-loading an unpacked extension in this test profile drops optional host grants.
  const reopened = await openSettings(extension);
  await reopened.getByRole('button', { name: 'Edit Notes' }).click();
  await allowModel(extension, reopened, notes);
  await reopened.close();
  const sent = receiveSelections(extension);
  const first = extension.context.pages()[0]!;
  const popup = await article(extension, first);
  await expect(popup.getByRole('combobox', { name: 'Model' }).locator('option:checked')).toHaveText('Reading');
  await popup.close();
  expect(extension.requests.filter(request => request.startsWith('POST'))).toEqual([]);
  await expect(await lookup(first)).toContainText('Translation received.');
  expect(sent).toEqual([
    ['https://notes.test/v1/chat/completions', 'notes-chat', 'Bearer synthetic-notes-key', 'Icelandic'],
  ]);
});

test('B08 · settings and the panel identify where a selection goes as two tabs switch between models', async ({ extension }) => {
  const settings = await configure(extension);
  const sent = receiveSelections(extension);
  const picker = await advanced(settings);
  await picker.selectOption({ label: notes.name });
  const details = settings.getByRole('main');
  await expect(details).toContainText(notes.baseUrl);
  await expect(details).toContainText(notes.modelId);
  await expect(details).toContainText('Simplified Chinese');
  await expect(details).toContainText(/single word.*sentence/);

  const first = extension.context.pages()[0]!;
  const second = await extension.context.newPage();
  const one = await article(extension, first);
  await one.getByRole('combobox', { name: 'Target language' }).selectOption('Japanese');
  const receiver = one.getByRole('region', { name: 'Selection translation' });
  await expect(receiver).toContainText(notes.name);
  await expect(receiver).toContainText(notes.baseUrl);
  await expect(receiver).toContainText(notes.modelId);
  await expect(receiver).toContainText('Japanese');
  await expect(one.getByText(/sentence for a single word/)).toBeVisible();
  await one.close();
  const two = await article(extension, second);
  await two.getByRole('combobox', { name: 'Model' }).selectOption({ label: notes.name });
  await two.getByRole('combobox', { name: 'Target language' }).selectOption({ label: 'Custom…' });
  await two.getByRole('textbox', { name: 'Custom language' }).fill('Dutch');
  await two.getByRole('button', { name: 'Apply' }).click();
  await expect(two.getByRole('region', { name: 'Selection translation' })).toContainText('Dutch');
  await two.close();
  expect(sent).toEqual([]);

  await expect(await lookup(first)).toContainText('Translation received.');
  await first.mouse.click(2, 2);
  await settings.bringToFront();
  await picker.selectOption({ label: 'Share with page translation' });
  await expect(details).toContainText(customModel.baseUrl);
  await expect(await lookup(second)).toContainText('Translation received.');
  await expect(await lookup(first)).toContainText('Translation received.');
  expect(sent).toEqual([
    ['https://notes.test/v1/chat/completions', 'notes-chat', 'Bearer synthetic-notes-key', 'Japanese'],
    ['https://notes.test/v1/chat/completions', 'notes-chat', 'Bearer synthetic-notes-key', 'Dutch'],
    ['https://model.test/proxy/v1/chat/completions', 'example-chat', 'Bearer synthetic-reading-key', 'Japanese'],
  ]);
});

test('B09 · deleting the selection model warns in open settings and never falls back to the default', async ({ extension }) => {
  const settings = await configure(extension);
  const sent = receiveSelections(extension);
  const picker = await advanced(settings);
  await picker.selectOption({ label: notes.name });
  const editor = await extension.context.newPage();
  await editor.goto(`chrome-extension://${extension.id}/options.html`);
  editor.on('dialog', dialog => dialog.accept());
  await editor.getByRole('button', { name: 'Delete Notes' }).click();
  await expect(editor.getByRole('button', { name: 'Edit Notes' })).toHaveCount(0);
  await expect(picker.locator('option:checked')).toHaveText('Unavailable model');
  await expect(settings.getByRole('alert')).toContainText('Choose a model');

  const page = extension.context.pages()[0]!;
  const popup = await article(extension, page);
  await expect(popup.getByRole('alert')).toContainText('Selection model unavailable');
  await expect(popup.getByRole('button', { name: 'Translate this page' })).toBeEnabled();
  await popup.close();
  await expect((await lookup(page)).getByRole('alert')).toContainText(/model.*Settings/i);
  expect(sent).toEqual([]);
  await page.mouse.click(2, 2);
  await settings.bringToFront();
  await picker.selectOption({ label: 'Share with page translation' });
  await expect(settings.getByRole('alert')).toHaveCount(0);
  await expect(await lookup(page)).toContainText('Translation received.');
  expect(sent).toEqual([
    ['https://model.test/proxy/v1/chat/completions', 'example-chat', 'Bearer synthetic-reading-key', 'Simplified Chinese'],
  ]);
});

test('B09 · a valid independent model still works with no default page model', async ({ extension }) => {
  const settings = await configure(extension);
  const sent = receiveSelections(extension);
  const picker = await advanced(settings);
  await picker.selectOption({ label: notes.name });
  await settings.getByRole('link', { name: 'Models' }).click();
  settings.on('dialog', dialog => dialog.accept());
  await settings.getByRole('button', { name: 'Delete Reading' }).click();
  await expect(settings.getByText('Choose a default model')).toBeVisible();
  const page = extension.context.pages()[0]!;
  const popup = await article(extension, page);
  await expect(popup.getByText('Choose a default model')).toBeVisible();
  await expect(popup.getByRole('button', { name: 'Translate this page' })).toHaveCount(0);
  const receiver = popup.getByRole('region', { name: 'Selection translation' });
  await expect(receiver).toContainText(notes.baseUrl);
  await popup.getByRole('combobox', { name: 'Target language' }).selectOption('Japanese');
  await expect(receiver).toContainText('Japanese');
  await popup.close();
  await expect(await lookup(page)).toContainText('Translation received.');
  expect(sent).toEqual([
    ['https://notes.test/v1/chat/completions', 'notes-chat', 'Bearer synthetic-notes-key', 'Japanese'],
  ]);
});

test('B09 · a missing temporary page model blocks both shared lookups and full pages until reselected', async ({ extension }) => {
  const settings = await configure(extension);
  const sent = receiveSelections(extension);
  const page = extension.context.pages()[0]!;
  const popup = await article(extension, page);
  await popup.getByRole('combobox', { name: 'Model' }).selectOption({ label: notes.name });
  await popup.getByRole('combobox', { name: 'Target language' }).selectOption('Japanese');
  await popup.close();
  await settings.bringToFront();
  settings.on('dialog', dialog => dialog.accept());
  await settings.getByRole('button', { name: 'Delete Notes' }).click();
  await expect(settings.getByRole('button', { name: 'Edit Notes' })).toHaveCount(0);
  const reopened = await extension.openPopup(page);
  await expect(reopened.getByText('Page model unavailable. Choose another model.')).toBeVisible();
  await expect(reopened.getByRole('button', { name: 'Translate this page' })).toHaveCount(0);
  await reopened.close();
  await expect((await lookup(page)).getByRole('alert')).toContainText(/model.*Settings/i);
  expect(sent).toEqual([]);

  await page.mouse.click(2, 2);
  const fixed = await extension.openPopup(page);
  await fixed.getByRole('combobox', { name: 'Model' }).selectOption({ label: customModel.name });
  await expect(fixed.getByRole('button', { name: 'Translate this page' })).toBeEnabled();
  await fixed.close();
  await expect(await lookup(page)).toContainText('Translation received.');
  expect(sent).toEqual([
    ['https://model.test/proxy/v1/chat/completions', 'example-chat', 'Bearer synthetic-reading-key', 'Japanese'],
  ]);
});

test('B09 · no account sends nothing and explains how to add the first model', async ({ extension }) => {
  const page = extension.context.pages()[0]!;
  const panel = await article(extension, page);
  await expect(panel.getByRole('button', { name: 'Set up a model' })).toBeVisible();
  await panel.close();
  await expect((await lookup(page)).getByRole('alert')).toContainText(/model.*Settings/i);
  const settings = await openSettings(extension, page);
  await advanced(settings);
  await expect(settings.getByRole('alert')).toContainText('Add a model');
  await settings.getByRole('link', { name: 'Preferences' }).click();
  await settings.getByRole('combobox', { name: 'Interface language' }).selectOption('zh-CN');
  await settings.getByRole('link', { name: '高级设置' }).click();
  await expect(settings.getByRole('combobox', { name: '划词模型' }).locator('option:checked')).toHaveText('与整页共用');
  await expect(settings.getByRole('main')).toContainText('所在句');
  await expect(settings.getByRole('alert')).toContainText('添加模型');
  expect(extension.requests.filter(request => request.startsWith('POST'))).toEqual([]);
});

test('B09/B12 · renaming a page model and switching selection models leave the active page task intact', async ({ extension }) => {
  const settings = await configure(extension, serial.model);
  const selections = receiveSelections(extension);
  const pages: string[][] = [];
  const gate = Promise.withResolvers<void>();
  extension.mockModel(serial.model.baseUrl, async request => {
    const { model, messages } = await request.json();
    const { target, paragraphs } = JSON.parse(messages[1].content);
    const { id, text } = singleParagraph(paragraphs);
    pages.push([model, request.headers.get('authorization')!, target, text]);
    if (pages.length === 1) await gate.promise;
    return translated([{ id, text: 'Translated: ' + text }]);
  });
  const page = extension.context.pages()[0]!;
  const panel = await article(extension, page, '<hr><p>Another paragraph.</p>');
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await expect.poll(() => pages.length).toBe(1);
  await panel.close();

  await settings.bringToFront();
  await settings.getByRole('button', { name: 'Edit Reading' }).click();
  await settings.getByLabel('Display name').fill('Renamed');
  await settings.getByRole('button', { name: 'Save model' }).click();
  await expect(settings.getByRole('button', { name: 'Edit Renamed' })).toBeVisible();
  const picker = await advanced(settings);
  await picker.selectOption({ label: 'Renamed' });
  await picker.selectOption({ label: notes.name });
  const reopened = await extension.openPopup(page);
  await expect(reopened.getByRole('combobox', { name: 'Model' }).locator('option:checked')).toHaveText('Renamed');
  await expect(reopened.getByRole('button', { name: 'Retranslate' })).toHaveCount(0);
  await expect(reopened.getByRole('region', { name: 'Selection translation' })).toContainText(notes.baseUrl);
  await reopened.close();
  await expect(await lookup(page)).toContainText('Translation received.');
  gate.resolve();
  await expect(page.getByText('Translated: Another paragraph.')).toBeVisible();
  expect(selections).toEqual([
    ['https://notes.test/v1/chat/completions', 'notes-chat', 'Bearer synthetic-notes-key', 'Simplified Chinese'],
  ]);
  expect(pages).toEqual([
    ['example-chat', 'Bearer synthetic-reading-key', 'Simplified Chinese', 'Selected phrase.'],
    ['example-chat', 'Bearer synthetic-reading-key', 'Simplified Chinese', 'Another paragraph.'],
  ]);
});
