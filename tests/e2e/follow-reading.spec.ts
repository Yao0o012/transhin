import { expect, test } from './extension';
import { mockTranslations, openArticle } from './reading';

test('C19 · a streaming middle paragraph neither blocks nor joins its stable neighbours', async ({ extension }) => {
  const article = await openArticle(extension, '<main></main>');
  const clock = await extension.context.newCDPSession(article);
  let elapsed = 0;
  async function advance(budget: number) {
    const expired = new Promise<void>(resolve => {
      clock.once('Emulation.virtualTimeBudgetExpired', () => resolve());
    });
    elapsed += budget;
    await clock.send('Emulation.setVirtualTimePolicy', { policy: 'advance', budget });
    await expired;
  }
  const requests: { at: number; texts: string[] }[] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    requests.push({ at: elapsed, texts: paragraphs.map(p => p.text) });
    return paragraphs.map(({ id, text }) => ({ id, text: '译 ' + text }));
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(popup.getByText('Waiting for new text')).toBeVisible();
  expect(requests).toEqual([]);
  await clock.send('Emulation.setVirtualTimePolicy', { policy: 'pause' });
  await article.getByRole('main').evaluate(main => {
    main.innerHTML = '<p>First.</p><p>Draft.</p><p>Last.</p>';
  });
  const paragraphs = article.locator('p');
  const middle = paragraphs.nth(1);
  for (let i = 1; i <= 6; i++) {
    await advance(200);
    await middle.evaluate((p, i) => { p.textContent = 'Draft ' + i + '.'; }, i);
    if (i < 5) expect(requests).toEqual([]);
    if (i === 5) await expect(popup.getByText('2 completed')).toBeVisible();
  }
  const settled = [{ at: 1000, texts: ['First.'] }, { at: 1000, texts: ['Last.'] }];
  await advance(999);
  await expect(popup.getByText('Waiting for text to settle')).toBeVisible();
  await expect(popup.getByText('2 / 2')).toBeVisible();
  await expect(paragraphs).toHaveText(['First.译 First.', 'Draft 6.', 'Last.译 Last.']);
  expect(requests).toEqual(settled);
  await advance(1);
  await expect(popup.getByText('3 completed')).toBeVisible();
  await expect(popup.getByText('Waiting for new text')).toBeVisible();
  await expect(paragraphs).toHaveText(['First.译 First.', 'Draft 6.译 Draft 6.', 'Last.译 Last.']);
  expect(requests).toEqual([...settled, { at: 2200, texts: ['Draft 6.'] }]);
});

test('B15 · an empty discussion keeps translating new comments after the panel closes', async ({ extension }) => {
  const article = await openArticle(extension, '<main></main>');
  const sent: string[] = [];
  mockTranslations(extension, ({ target, paragraphs }) => paragraphs.map(({ id, text }) => {
    sent.push(target + ' / ' + text);
    return { id, text: 'Result ' + text };
  }));
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(popup.getByText('Waiting for new text')).toBeVisible();
  await popup.getByRole('combobox', { name: 'Target language' }).selectOption('French');
  expect(sent).toEqual([]);
  await popup.close();

  const discussion = article.getByRole('main');
  await discussion.evaluate(main => main.insertAdjacentHTML('beforeend', '<p>First comment.</p>'));
  await expect(article.getByText('Result First comment.', { exact: true })).toBeVisible();
  const reopened = await extension.openPopup(article);
  await expect(reopened.getByText('Waiting for new text')).toBeVisible();
  await discussion.evaluate(main => main.insertAdjacentHTML('beforeend', '<p>Second comment.</p>'));
  await expect(reopened.getByText('Waiting for text to settle')).toBeVisible();
  await expect(reopened.getByText('1 / 1')).toBeVisible();
  await expect(article.getByText('Result Second comment.', { exact: true })).toBeVisible();
  await expect(reopened.getByText('Waiting for new text')).toBeVisible();
  await expect(reopened.getByText('2 / 2')).toBeVisible();
  expect(sent).toEqual(['Simplified Chinese / First comment.', 'Simplified Chinese / Second comment.']);
});

test('B15/B21 · the panel explains continued charges and can pause an idle task across tabs', async ({ extension }) => {
  const article = await openArticle(extension, '<main></main>');
  const sent: string[] = [];
  mockTranslations(extension, ({ paragraphs }) => paragraphs.map(({ id, text }) => {
    sent.push(text);
    return { id, text: 'Result ' + text };
  }));
  const popup = await extension.openPopup(article);
  const scope = /new and edited text.*may incur charges/i;
  await expect(popup.getByText(scope)).toBeVisible();
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(popup.getByText('Waiting for new text')).toBeVisible();
  await expect(popup.getByText(scope)).toBeVisible();
  await popup.getByRole('button', { name: 'Pause' }).click();
  await expect(popup.getByRole('heading', { name: 'Paused' })).toBeVisible();
  await popup.close();
  const other = await extension.context.newPage();
  await other.bringToFront();
  await article.evaluate(() => { document.body.innerHTML = '<p>A draft.</p>'; });
  await article.evaluate(() => { document.querySelector('p')!.textContent = 'Final version.'; });
  const reopened = await extension.openPopup(article);
  await expect(reopened.getByText('1 pending')).toBeVisible();
  expect(sent).toEqual([]);
  await reopened.getByRole('button', { name: 'Resume' }).click();
  await expect(article.getByText('Result Final version.')).toBeVisible();
  await expect(reopened.getByText('Waiting for new text')).toBeVisible();
  expect(sent).toEqual(['Final version.']);
});

test('B16 · newly readable text waits for stability when a responsive layout expands', async ({ extension }) => {
  const article = await openArticle(extension, `
    <style>@media (max-width: 800px) { aside { display: none } }</style>
    <aside><p>Side note.</p></aside>`);
  await article.setViewportSize({ width: 640, height: 600 });
  const sent: string[] = [];
  mockTranslations(extension, ({ paragraphs }) => paragraphs.map(({ id, text }) => {
    sent.push(text);
    return { id, text: 'Result ' + text };
  }));
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(popup.getByText('Waiting for new text')).toBeVisible();
  await article.setViewportSize({ width: 1024, height: 600 });
  await expect(popup.getByText('Waiting for text to settle')).toBeVisible();
  expect(sent).toEqual([]);
  await expect(article.getByText('Result Side note.')).toBeVisible();
  expect(sent).toEqual(['Side note.']);
});

test('B16 · the initial streamed text waits while a separate comment finishes', async ({ extension }) => {
  const article = await openArticle(extension, '<p>Initial draft.</p>');
  const sent: string[] = [];
  mockTranslations(extension, ({ paragraphs }) => paragraphs.map(({ id, text }) => {
    sent.push(text);
    return { id, text: 'Result ' + text };
  }));
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(popup.getByText('Waiting for text to settle')).toBeVisible();
  await expect(popup.getByText('0 / 0')).toBeVisible();
  await article.evaluate(async () => {
    const reply = document.querySelector('p')!;
    document.body.insertAdjacentHTML('beforeend', '<p>Independent comment.</p>');
    for (let i = 1; i <= 7; i++) {
      await new Promise(resolve => setTimeout(resolve, 200));
      reply.textContent = 'Reply ' + i;
    }
  });
  await expect(article.getByText('Result Independent comment.')).toBeVisible();
  expect(sent).toEqual(['Independent comment.']);
  await expect(article.getByText('Result Reply 7')).toBeVisible();
  await expect(popup.getByText('2 / 2')).toBeVisible();
  expect(sent).toEqual(['Independent comment.', 'Reply 7']);
});

test('B22/B23 · stopping while text settles ends follow-up even if new text arrives', async ({ extension }) => {
  const article = await openArticle(extension, '<p>Still loading.</p>');
  const sent: string[] = [];
  mockTranslations(extension, ({ paragraphs }) => paragraphs.map(({ id, text }) => {
    sent.push(text);
    return { id, text: 'Result ' + text };
  }));
  const popup = await extension.openPopup(article);
  const start = popup.getByRole('button', { name: 'Translate this page' });
  const restore = popup.getByRole('button', { name: 'Restore original' });
  for (const action of ['cancel', 'restore', 'navigate']) {
    await start.click();
    if (action === 'cancel') await extension.answerPermission(true);
    await expect(popup.getByText('Waiting for text to settle')).toBeVisible();
    if (action === 'cancel') {
      await popup.getByRole('button', { name: 'Cancel' }).click();
      await expect(popup.getByRole('heading', { name: 'Cancelled' })).toBeVisible();
    } else if (action === 'restore') await restore.click();
    else await article.evaluate(() => history.pushState({}, '', '/another-article'));
    await article.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<p>New addition.</p>'));
    await new Promise(resolve => setTimeout(resolve, 1200));
    expect(sent).toEqual([]);
    if (action === 'cancel') await restore.click();
    await expect(start).toBeEnabled();
  }
});
