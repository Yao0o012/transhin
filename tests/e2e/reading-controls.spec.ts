import { expect, test } from './extension';
import { customModel, notes, openSettings, saveModel } from './models';
import { mockTranslations, openArticle, translated, translationRequest, singleParagraph } from './reading';

test('B11/B15/B22 · cancelling an idle task keeps results until the shortcut restores even a redrawn paragraph', async ({ extension }) => {
  const article = await openArticle(extension, `
    <nav><a href="#topic" onclick="this.textContent='Followed'">Jump</a></nav>
    <p id="topic" style="display:flex">Discussion.</p><hr><p>Invalid.</p>
    <input aria-label="Draft">`);
  await article.getByRole('textbox').fill('My notes');
  const sent: string[] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    const { id, text } = singleParagraph(paragraphs);
    sent.push(text);
    return text === 'Invalid.' ? [] : [{ id, text: '讨论。' }];
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('combobox', { name: 'Target language' }).selectOption('Japanese');
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(panel.getByText('Waiting for new text')).toBeVisible();
  await expect(panel.getByText('2 / 2')).toBeVisible();
  const retry = article.getByRole('button', { name: 'Retry' });
  await expect(retry).toBeVisible();
  await panel.getByRole('button', { name: 'Cancel' }).click();
  await expect(panel.getByRole('heading', { name: 'Cancelled' })).toBeVisible();
  await expect(retry).toHaveCount(0);
  await panel.close();

  const topic = article.locator('#topic');
  await topic.evaluate(node => {
    node.replaceWith(node.cloneNode(true));
    document.body.insertAdjacentHTML('beforeend', '<p>New comment.</p>');
  });
  // A site can reuse the wrapper for its own controls during a redraw.
  await article.getByText('讨论。', { exact: true }).evaluate(output => {
    const wrapper = output.cloneNode(false);
    const field = document.createElement('input');
    field.setAttribute('aria-label', 'Site notes');
    field.value = 'Still editing';
    wrapper.appendChild(field);
    document.body.appendChild(wrapper);
  });
  const reopened = await extension.openPopup(article);
  await new Promise(resolve => setTimeout(resolve, 1200));
  await expect(reopened.getByRole('heading', { name: 'Cancelled' })).toBeVisible();
  await expect(reopened.getByText('2 / 2')).toBeVisible();
  await expect(topic).toHaveText('Discussion.讨论。');
  await expect(topic).toHaveCSS('flex-wrap', 'wrap');
  await reopened.close();

  await extension.shortcut('Y');
  await expect(topic).toHaveText('Discussion.');
  await expect(topic).toHaveCSS('flex-wrap', 'nowrap');
  await expect(article.getByLabel('Draft')).toHaveValue('My notes');
  await expect(article.getByLabel('Site notes')).toHaveValue('Still editing');
  await article.getByRole('link', { name: 'Jump' }).click();
  await expect(article).toHaveURL(/#topic$/);
  await expect(article.getByRole('link', { name: 'Followed' })).toBeVisible();
  const restored = await extension.openPopup(article);
  await expect(restored.getByRole('combobox', { name: 'Target language' })).toHaveValue('Japanese');
  await expect(restored.getByRole('button', { name: 'Translate this page' })).toBeEnabled();
  expect(sent).toEqual(['Discussion.', 'Invalid.']);
});

test('B11/B17/B20/B21 · repeated tab changes preserve a manual pause and only the final stable edit is sent on resume', async ({ extension }) => {
  const article = await openArticle(extension, '<p>First.</p>');
  const sent: string[] = [];
  const release = Promise.withResolvers<void>();
  mockTranslations(extension, async ({ paragraphs }) => {
    const { id, text } = singleParagraph(paragraphs);
    sent.push(text);
    if (text === 'First.') await release.promise;
    return [{ id, text: '译 ' + text }];
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await panel.close();
  await expect.poll(() => sent).toEqual(['First.']);

  const other = await extension.context.newPage();
  await other.bringToFront();
  await article.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<p id="comment">Second.</p>'));
  release.resolve();
  await expect(article.getByText('译 First.')).toBeVisible();
  await new Promise(resolve => setTimeout(resolve, 1300));
  expect(sent).toEqual(['First.']);
  const resumed = await extension.openPopup(article);
  await expect(resumed.getByText('2 completed')).toBeVisible();
  await resumed.getByRole('button', { name: 'Pause' }).click();
  await expect(resumed.getByRole('heading', { name: 'Paused' })).toBeVisible();
  await resumed.close();

  const comment = article.locator('#comment');
  for (const version of ['Third.', 'Fourth.']) {
    await other.bringToFront();
    await comment.evaluate((node, value) => { node.textContent = value; }, version);
    const paused = await extension.openPopup(article);
    await expect(paused.getByRole('heading', { name: 'Paused' })).toBeVisible();
    await expect(paused.getByText('1 pending')).toBeVisible();
    await expect(paused.getByText('1 completed')).toBeVisible();
    await expect(paused.getByText(version === 'Third.' ? '1 skipped' : '2 skipped')).toBeVisible();
    await paused.close();
  }
  expect(sent).toEqual(['First.', 'Second.']);
  const latest = await extension.openPopup(article);
  await comment.evaluate(node => { node.textContent = 'Final.'; });
  await expect(latest.getByText('Waiting for text to settle')).toBeVisible();
  await expect(latest.getByText('4 / 4')).toBeVisible();
  await latest.getByRole('button', { name: 'Resume' }).click();
  await expect(latest.getByText('5 / 5')).toBeVisible();
  await expect(latest.getByText('3 skipped')).toBeVisible();
  await expect(latest.getByText('2 completed')).toBeVisible();
  await expect(comment).toHaveText('Final.译 Final.');
  await latest.getByRole('button', { name: 'Pause' }).click();
  await expect(latest.getByRole('heading', { name: 'Paused' })).toBeVisible();
  await latest.close();
  await article.getByText('译 Final.', { exact: true }).evaluate(output => {
    const wrapper = output.cloneNode(false);
    wrapper.textContent = 'Local annotation';
    document.body.appendChild(wrapper);
  });
  await extension.shortcut('Y');
  await expect(article.locator('p')).toHaveText(['First.', 'Final.']);
  await expect(article.getByText('Local annotation')).toBeVisible();
  expect(sent).toEqual(['First.', 'Second.', 'Final.']);
});

for (const timing of ['queued', 'later'] as const) {
  test(`B09/B11/B22 · the page shortcut restores after a revision change with a ${timing} comment and after model deletion`, async ({ extension }) => {
    const article = await openArticle(extension, '<p>Opening.</p>');
    const sent: string[][] = [];
    mockTranslations(extension, ({ paragraphs, target }, request) => {
      const { id, text } = singleParagraph(paragraphs);
      sent.push([request.headers.get('authorization')!, target, text]);
      return [{ id, text: '译 ' + text }];
    });
    const initial = await extension.openPopup(article);
    await initial.getByRole('button', { name: 'Translate this page' }).click();
    await extension.answerPermission(true);
    await expect(initial.getByText('1 completed')).toBeVisible();
    await initial.getByRole('combobox', { name: 'Target language' }).selectOption('Japanese');
    const addComment = () => article.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<article><p>Comment.</p></article>'));
    if (timing === 'queued') {
      await initial.getByRole('button', { name: 'Pause' }).click();
      await addComment();
      await expect(initial.getByText('1 pending')).toBeVisible();
    }
    await initial.close();

    const replacement = { ...customModel, apiKey: 'synthetic-replacement' };
    const settings = await openSettings(extension, article);
    await saveModel(settings, replacement);
    await settings.close();
    const stopped = await extension.openPopup(article);
    await expect(stopped.getByRole('heading', { name: 'Stopped' })).toBeVisible();
    await expect(stopped.getByRole('alert')).toContainText('The model settings changed.');
    if (timing === 'later') {
      await addComment();
      // Give the new comment a full stability interval after the task has stopped.
      await new Promise(resolve => setTimeout(resolve, 1200));
    }
    await expect(stopped.getByText('1 completed')).toBeVisible();
    await expect(stopped.getByText('0 failed')).toBeVisible();
    await expect(article.locator('p')).toHaveText(['Opening.译 Opening.', 'Comment.']);
    if (timing === 'queued') {
      await expect(stopped.getByText('1 / 2')).toBeVisible();
      await expect(stopped.getByText('1 cancelled')).toBeVisible();
    } else {
      await expect(stopped.getByText('1 / 1')).toBeVisible();
      await expect(stopped.getByText('0 cancelled')).toBeVisible();
    }
    await expect(stopped.getByRole('button', { name: 'Retranslate' })).toBeEnabled();
    // The next shortcut checks the exact arrival order at the replacement account.
    await stopped.evaluate(() => chrome.storage.local.set({ cloudConcurrency: 1 }));
    await stopped.close();
    await extension.shortcut('Y');
    await expect(article.locator('p')).toHaveText(['Opening.', 'Comment.']);
    expect(sent).toEqual([['Bearer synthetic-reading-key', 'Simplified Chinese', 'Opening.']]);

    await extension.shortcut('Y');
    await expect(article.locator('p')).toHaveText(['Opening.译 Opening.', 'Comment.译 Comment.']);
    const editor = await openSettings(extension, article);
    editor.once('dialog', dialog => dialog.accept());
    await editor.getByRole('button', { name: 'Delete Reading' }).click();
    await expect(editor.getByLabel('Display name')).toHaveValue('');
    await editor.close();
    await extension.shortcut('Y');
    await expect(article.locator('p')).toHaveText(['Opening.', 'Comment.']);
    const restored = await extension.openPopup(article);
    await expect(restored.getByRole('button', { name: 'Set up a model' })).toBeVisible();
    expect(sent).toEqual([
      ['Bearer synthetic-reading-key', 'Simplified Chinese', 'Opening.'],
      ['Bearer synthetic-replacement', 'Japanese', 'Opening.'],
      ['Bearer synthetic-replacement', 'Japanese', 'Comment.'],
    ]);
  });
}

test('B11/B15/B22 · new comments use the original account and target until retranslation aborts the old request', async ({ extension }) => {
  const article = await openArticle(extension, '<p>Original.</p>');
  const settings = await openSettings(extension, article);
  await settings.getByRole('button', { name: 'Add model' }).click();
  await saveModel(settings, notes);
  await settings.close();
  const sent: string[][] = [];
  const release = Promise.withResolvers<void>();
  let late: AbortSignal | undefined;
  for (const url of [customModel.baseUrl, notes.baseUrl]) {
    extension.mockModel(url, async request => {
      const { target, paragraphs } = await translationRequest(request);
      const { id, text } = singleParagraph(paragraphs);
      sent.push([request.url, (await request.json()).model, target, text]);
      if (text === 'Comment.' && target === 'Simplified Chinese') {
        late = request.signal;
        await release.promise;
      }
      return translated([{ id, text: target + ' / ' + text }]);
    });
  }
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(panel.getByText('1 completed')).toBeVisible();
  await panel.getByRole('combobox', { name: 'Model' }).selectOption({ label: notes.name });
  await panel.getByRole('combobox', { name: 'Target language' }).selectOption('Japanese');
  await article.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<article><p>Comment.</p></article>'));
  await expect.poll(() => sent).toEqual([
    ['https://model.test/proxy/v1/chat/completions', 'example-chat', 'Simplified Chinese', 'Original.'],
    ['https://model.test/proxy/v1/chat/completions', 'example-chat', 'Simplified Chinese', 'Comment.'],
  ]);
  await expect(panel.getByText('1 / 2')).toBeVisible();
  const notesAccess = () => panel.evaluate(() => chrome.permissions.contains({ origins: ['https://notes.test/*'] }));
  await panel.getByRole('button', { name: 'Retranslate' }).click();
  expect(await notesAccess()).toBe(false);
  expect(late?.aborted).toBe(false);
  await extension.answerPermission(true);
  await expect.poll(async () => ({
    granted: await notesAccess(), aborted: late?.aborted,
  })).toEqual({ granted: true, aborted: true });
  release.resolve();
  await expect(panel.getByText('2 completed')).toBeVisible();
  await expect(panel.getByText('Waiting for new text')).toBeVisible();
  await expect(article.locator('p')).toHaveText(['Original.Japanese / Original.', 'Comment.Japanese / Comment.']);
  await panel.close();
  await extension.shortcut('Y');
  await expect(article.locator('p')).toHaveText(['Original.', 'Comment.']);
  expect(sent.slice(2)).toEqual([
    ['https://notes.test/v1/chat/completions', 'notes-chat', 'Japanese', 'Original.'],
    ['https://notes.test/v1/chat/completions', 'notes-chat', 'Japanese', 'Comment.'],
  ]);
});

test('B11/B22/B23 · a shortcut task ends on restore or a route change, including during stability checks and requests', async ({ extension }) => {
  const article = await openArticle(extension, '<p id="chapter">Draft.</p>');
  const sent: string[] = [];
  const release = Promise.withResolvers<void>();
  const pending: AbortSignal[] = [];
  mockTranslations(extension, async ({ paragraphs }, request) => {
    const { id, text } = singleParagraph(paragraphs);
    sent.push(text);
    pending.push(request.signal);
    await release.promise;
    return [{ id, text: '迟到的译文' }];
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(panel.getByText('Waiting for text to settle')).toBeVisible();
  await panel.close();
  await extension.shortcut('Y');
  const restored = await extension.openPopup(article);
  await expect(restored.getByRole('button', { name: 'Translate this page' })).toBeEnabled();
  await restored.close();
  expect(sent).toEqual([]);

  await article.locator('p').evaluate(node => { node.textContent = 'Old article.'; });
  await extension.shortcut('Y');
  await expect.poll(() => sent).toEqual(['Old article.']);
  await article.evaluate(() => { location.hash = 'chapter'; });
  await expect(article).toHaveURL(/#chapter$/);
  const same = await extension.openPopup(article);
  await expect(same.getByText('1 pending')).toBeVisible();
  expect(pending[0]?.aborted).toBe(false);
  await same.close();
  await article.evaluate(() => {
    history.replaceState({}, '', '?next');
    document.querySelector('p')!.textContent = 'New article.';
  });
  await expect.poll(() => pending[0]?.aborted).toBe(true);
  await new Promise(resolve => setTimeout(resolve, 1200));
  expect(sent).toEqual(['Old article.']);

  await extension.shortcut('Y');
  await expect.poll(() => sent).toEqual(['Old article.', 'New article.']);
  await extension.shortcut('Y');
  await expect.poll(() => pending[1]?.aborted).toBe(true);
  release.resolve();
  const next = await extension.openPopup(article);
  await expect(next.getByRole('button', { name: 'Translate this page' })).toBeEnabled();
  await expect(article.locator('p')).toHaveText('New article.');
  expect(sent).toEqual(['Old article.', 'New article.']);
});
