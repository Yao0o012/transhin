import type { Page } from '@playwright/test';
import { expect, test, type Extension } from './extension';
import { notes, openSettings, saveModel } from './models';
import { addPrompt } from './prompts';
import { mockTranslations, singleParagraph } from './reading';
import { allowModel, selectionButton, selectionRequest, selectionResult } from './selection';

const manual = 'Use simple terms.\nKeep sentences short.';
const passage = 'The estimates may change.';

async function setup(extension: Extension) {
  const settings = await openSettings(extension);
  await saveModel(settings);
  await settings.getByRole('link', { name: 'Preferences' }).click();
  await settings.getByRole('radio', { name: 'Technical documentation' }).check();
  await expect(settings.getByRole('status')).toContainText(/saved/i);
  await settings.getByRole('link', { name: 'Custom prompts' }).click();
  await addPrompt(settings, 'Manual', manual);
  await settings.getByRole('button', { name: /Set as default/ }).click();
  await expect(settings.getByText('Default', { exact: true })).toBeVisible();
  const article = extension.context.pages()[0]!;
  await extension.context.route('https://reader.test/**', route =>
    route.fulfill({ contentType: 'text/html', body: '<p><span>' + passage + '</span></p>' }));
  await article.goto('https://reader.test/article');
  return { article, settings };
}

function rules(panel: Page) {
  return {
    style: panel.getByRole('combobox', { name: 'Translation style' }),
    prompt: panel.getByRole('combobox', { name: 'Custom prompt' }),
    translate: panel.getByRole('button', { name: 'Translate this page' }),
    restore: panel.getByRole('button', { name: 'Restore original' }),
  };
}

async function received(request: Request) {
  const { messages } = await request.json();
  const system = messages[0].content;
  const { prompt, paragraphs } = JSON.parse(messages[1].content);
  const style = /uncertainty/i.test(system) ? 'academic' : /preconditions/i.test(system) ? 'technical' : 'unknown';
  return { text: singleParagraph(paragraphs).text, style, prompt };
}

test('C03 · style and prompt overrides are independent per document and reset on reload', async ({ extension }) => {
  const { article } = await setup(extension);
  const sent: Awaited<ReturnType<typeof received>>[] = [];
  mockTranslations(extension, async ({ paragraphs }, request) => {
    const input = await received(request);
    sent.push(input);
    return [{ id: singleParagraph(paragraphs).id, text: input.style === 'academic' ? '估计值可能发生变化。' : '估值可能变化。' }];
  });

  const panel = await extension.openPopup(article);
  await expect(rules(panel).style).toBeVisible();
  await rules(panel).style.selectOption({ label: 'Academic papers' });
  await rules(panel).prompt.selectOption({ label: 'Off' });
  await panel.close();
  const a = await extension.openPopup(article);
  await expect(rules(a).style.locator('option:checked')).toHaveText('Academic papers');
  await expect(rules(a).prompt.locator('option:checked')).toHaveText('Off');
  expect(extension.requests).toEqual(['GET ' + article.url()]);
  await rules(a).translate.click();
  await extension.answerPermission(true);
  await expect(article.getByText('估计值可能发生变化。')).toBeVisible();
  expect(sent).toEqual([{ text: passage, style: 'academic', prompt: undefined }]);
  await rules(a).restore.click();
  await expect(article.locator('body')).toHaveText(passage);
  await a.close();

  const other = await extension.context.newPage();
  await other.goto(article.url());
  const b = await extension.openPopup(other);
  await expect(rules(b).style.locator('option:checked')).toHaveText(/Follow default.*Technical documentation/);
  await expect(rules(b).prompt.locator('option:checked')).toHaveText(/Follow default.*Manual/);
  expect(sent).toHaveLength(1);
  await rules(b).translate.click();
  await expect(other.getByText('估值可能变化。')).toBeVisible();
  expect(sent[1]).toEqual({ text: passage, style: 'technical', prompt: manual });
  await b.close();

  const reopened = await extension.openPopup(article);
  await expect(rules(reopened).style.locator('option:checked')).toHaveText('Academic papers');
  await expect(rules(reopened).prompt.locator('option:checked')).toHaveText('Off');
  await rules(reopened).prompt.selectOption({ index: 0 });
  expect(sent).toHaveLength(2);
  await rules(reopened).translate.click();
  await expect(article.getByText('估计值可能发生变化。')).toBeVisible();
  expect(sent[2]).toEqual({ text: passage, style: 'academic', prompt: manual });
  await rules(reopened).restore.click();
  await rules(reopened).style.selectOption({ index: 0 });
  await expect(rules(reopened).style.locator('option:checked')).toHaveText(/Follow default.*Technical documentation/);
  await rules(reopened).prompt.selectOption({ label: 'Off' });
  await rules(reopened).style.selectOption({ label: 'Academic papers' });
  await reopened.close();
  await article.reload();
  const reset = await extension.openPopup(article);
  await expect(rules(reset).style.locator('option:checked')).toHaveText(/Follow default.*Technical documentation/);
  await expect(rules(reset).prompt.locator('option:checked')).toHaveText(/Follow default.*Manual/);
  await expect(other.getByText('估值可能变化。')).toBeVisible();
  expect(sent).toHaveLength(3);
});

const poetry = 'Preserve metre.\nKeep the rhyme.';

test('C05 · an explicit page prompt follows a rename but never falls back after deletion', async ({ extension }) => {
  const { article, settings } = await setup(extension);
  await addPrompt(settings, 'Poetry', poetry);
  const sent: Awaited<ReturnType<typeof received>>[] = [];
  mockTranslations(extension, async ({ paragraphs }, request) => {
    const input = await received(request);
    sent.push(input);
    return [{ id: singleParagraph(paragraphs).id, text: input.prompt === poetry ? '估值亦可变。' : '估值可能变化。' }];
  });
  const first = await extension.openPopup(article);
  const prompt = rules(first).prompt;
  await expect(prompt.getByRole('option', { name: 'Poetry' })).toHaveCount(1);
  await prompt.selectOption({ label: 'Poetry' });
  await expect(first.locator('body')).not.toContainText(/simple terms|metre/);
  await first.close();

  await settings.bringToFront();
  await settings.getByRole('button', { name: 'Edit Poetry' }).click();
  await settings.getByLabel('Prompt name').fill('Verse');
  await settings.getByRole('button', { name: 'Save prompt' }).click();
  await expect(settings.getByRole('status')).toHaveText('Prompt saved');
  const renamed = await extension.openPopup(article);
  await expect(rules(renamed).prompt.locator('option:checked')).toHaveText('Verse');
  expect(extension.requests).toEqual(['GET ' + article.url()]);
  await rules(renamed).translate.click();
  await extension.answerPermission(true);
  await expect(article.getByText('估值亦可变。')).toBeVisible();
  expect(sent).toEqual([{ text: passage, style: 'technical', prompt: poetry }]);
  await rules(renamed).restore.click();
  await expect(article.locator('body')).toHaveText(passage);
  await renamed.close();

  await settings.bringToFront();
  settings.once('dialog', dialog => dialog.accept());
  await settings.getByRole('button', { name: 'Delete Verse' }).click();
  await expect(settings.getByRole('status')).toHaveText('Prompt deleted');
  await addPrompt(settings, 'Verse', 'A different preference.');
  const missing = await extension.openPopup(article);
  await expect(missing.getByRole('alert')).toContainText(/prompt.*deleted/i);
  await expect(rules(missing).translate).toBeDisabled();
  await expect(rules(missing).prompt.locator('option:checked')).toHaveText(/deleted/i);
  await rules(missing).prompt.selectOption({ label: 'Off' });
  await expect(missing.getByRole('alert')).toHaveCount(0);
  await expect(rules(missing).translate).toBeEnabled();
  await rules(missing).prompt.selectOption({ index: 0 });
  expect(sent).toHaveLength(1);
  await rules(missing).translate.click();
  await expect(article.getByText('估值可能变化。')).toBeVisible();
  expect(sent[1]).toEqual({ text: passage, style: 'technical', prompt: manual });
});

test('C04/C05 · the page shortcut keeps document choices across articles and stops at a missing prompt', async ({ extension }) => {
  const { article, settings } = await setup(extension);
  await addPrompt(settings, 'Poetry', poetry);
  const sent: Awaited<ReturnType<typeof received>>[] = [];
  mockTranslations(extension, async ({ paragraphs }, request) => {
    const input = await received(request);
    sent.push(input);
    return [{ id: singleParagraph(paragraphs).id, text: input.prompt === poetry ? '估值亦可变。' : '估值可能变化。' }];
  });
  const panel = await extension.openPopup(article);
  await rules(panel).style.selectOption({ label: 'Academic papers' });
  await rules(panel).prompt.selectOption({ label: 'Poetry' });
  const allow = panel.getByRole('button', { name: 'Allow access to model.test' });
  await allow.click();
  await extension.answerPermission(true);
  await expect(allow).toHaveCount(0);
  await panel.close();
  expect(sent).toEqual([]);

  await extension.shortcut('Y');
  await expect.poll(() => sent).toEqual([{ text: passage, style: 'academic', prompt: poetry }]);
  await expect(article.getByText('估值亦可变。')).toBeVisible();
  await article.evaluate(() => {
    history.pushState(null, '', '/next');
    document.querySelector('p')!.textContent = 'Treat estimates with care.';
  });
  await expect(article.locator('body')).toHaveText('Treat estimates with care.');
  const next = await extension.openPopup(article);
  await expect(rules(next).translate).toBeEnabled();
  await expect(rules(next).style.locator('option:checked')).toHaveText('Academic papers');
  await expect(rules(next).prompt.locator('option:checked')).toHaveText('Poetry');
  await next.close();

  await settings.bringToFront();
  settings.once('dialog', dialog => dialog.accept());
  await settings.getByRole('button', { name: 'Delete Poetry' }).click();
  await expect(settings.getByRole('status')).toHaveText('Prompt deleted');
  await article.bringToFront();
  const [missing] = await Promise.all([
    extension.context.waitForEvent('page', {
      predicate: page => page.url() === 'chrome-extension://' + extension.id + '/popup.html',
      timeout: 5000,
    }),
    extension.shortcut('Y'),
  ]);
  await expect(missing.getByRole('alert')).toContainText(/prompt.*deleted/i);
  await expect(rules(missing).translate).toBeDisabled();
  await rules(missing).prompt.selectOption({ label: 'Off' });
  await missing.close();
  expect(sent).toHaveLength(1);
  await extension.shortcut('Y');
  await expect(article.getByText('估值可能变化。')).toBeVisible();
  expect(sent[1]).toEqual({ text: 'Treat estimates with care.', style: 'academic', prompt: undefined });
  const changed = await extension.openPopup(article);
  await rules(changed).prompt.selectOption({ label: 'Manual' });
  await changed.close();
  await extension.shortcut('Y');
  await expect(article.locator('body')).toHaveText('Treat estimates with care.');
  expect(sent).toHaveLength(2);
});

test('C04 · keep active rules through retry and new text until retranslation, preserving an independent lookup', async ({ extension }) => {
  const { article, settings } = await setup(extension);
  await addPrompt(settings, 'Poetry', poetry);
  await settings.getByRole('link', { name: 'Models' }).click();
  await settings.getByRole('button', { name: 'Add model' }).click();
  await saveModel(settings, notes);
  await allowModel(extension, settings, notes);
  await settings.getByRole('link', { name: 'Advanced' }).click();
  await settings.getByRole('combobox', { name: 'Selection model' }).selectOption({ label: notes.name });

  const more = 'The revised estimate is higher.';
  const sent: Awaited<ReturnType<typeof received>>[] = [];
  const late = Promise.withResolvers<void>();
  const lookup = Promise.withResolvers<void>();
  let pendingPage: AbortSignal | undefined;
  let pendingLookup: AbortSignal | undefined;
  mockTranslations(extension, async ({ paragraphs }, request) => {
    const input = await received(request);
    sent.push(input);
    if (sent.length === 1) return [];
    if (input.text === more && input.prompt === manual) {
      pendingPage = request.signal;
      await late.promise;
    }
    const prefix = input.prompt === manual ? '旧译 ' : '新译 ';
    return [{ id: singleParagraph(paragraphs).id, text: prefix + input.text }];
  });
  extension.mockModel(notes.baseUrl, async request => {
    const input = await selectionRequest(request);
    expect(input.text).toBe(passage);
    expect(input).not.toHaveProperty('prompt');
    pendingLookup = request.signal;
    await lookup.promise;
    return selectionResult(input, '独立译文。');
  });
  const panel = await extension.openPopup(article);
  await rules(panel).translate.click();
  await extension.answerPermission(true);
  const retry = article.getByRole('button', { name: 'Retry' });
  await expect(retry).toBeVisible();
  await rules(panel).style.selectOption({ label: 'Academic papers' });
  await rules(panel).prompt.selectOption({ label: 'Poetry' });
  await expect(panel.getByText(/Current task.*model\.test.*Simplified Chinese.*Technical documentation.*Manual/)).toBeVisible();
  await expect(panel.getByText('Next translation')).toBeVisible();
  await expect(rules(panel).prompt.locator('option:checked')).toHaveText('Poetry');
  await expect(rules(panel).style.locator('option:checked')).toHaveText('Academic papers');
  await panel.close();
  expect(sent).toEqual([{ text: passage, style: 'technical', prompt: manual }]);

  await retry.click();
  await expect(article.getByText('旧译 ' + passage)).toBeVisible();
  await article.evaluate(text => {
    const p = document.createElement('p');
    p.textContent = text;
    document.body.append(document.createElement('hr'), p);
  }, more);
  try {
    await expect.poll(() => pendingPage?.aborted).toBe(false);
    await article.getByText(passage, { exact: true }).selectText();
    await selectionButton(article).click();
    await expect.poll(() => pendingLookup?.aborted).toBe(false);
    const reopened = await extension.openPopup(article);
    await expect(reopened.getByText(/Current task.*Manual/)).toBeVisible();
    expect(sent).toEqual([passage, passage, more].map(text => ({ text, style: 'technical', prompt: manual })));
    await reopened.getByRole('button', { name: 'Retranslate' }).click();
    await expect.poll(() => pendingPage?.aborted).toBe(true);
    await expect(article.getByText('新译 ' + more)).toBeVisible();
    await expect(reopened.getByText(/Current task.*Academic papers.*Poetry/)).toBeVisible();
    expect(pendingLookup?.aborted).toBe(false);
    await reopened.close();
  } finally {
    late.resolve();
    lookup.resolve();
  }
  await expect(article.getByRole('dialog')).toContainText('独立译文。');
  await expect(article.getByText('新译 ' + passage)).toBeVisible();
  await expect(article.getByText(/旧译/)).toHaveCount(0);
  expect(sent.slice(3)).toEqual([passage, more].map(text => ({ text, style: 'academic', prompt: poetry })));
  await extension.shortcut('Y');
  await expect(article.locator('body')).toHaveText(passage + more);
  expect(sent).toHaveLength(5);
});
