import { expect, test } from './extension';
import { serial, mockTranslations, openArticle, singleParagraph } from './reading';

test('A08/A10 · progress survives closing the popup and reflects late results and retries', async ({ extension }) => {
  const article = await openArticle(extension, '<p>First.</p><hr><p>Missing.</p><hr><p>Last.</p>');
  const sent: string[] = [];
  const release = Promise.withResolvers<void>();
  mockTranslations(extension, async ({ paragraphs }) => {
    const { id, text } = singleParagraph(paragraphs);
    sent.push(text);
    if (text === 'Last.') await release.promise;
    if (text === 'Missing.' && sent.length === 2) return [];
    return [{ id, text: '译文 ' + text }];
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await popup.close();
  await expect(article.getByText('译文 First.')).toBeVisible();
  await expect.poll(() => sent).toEqual(['First.', 'Missing.', 'Last.']);

  const reopened = await extension.openPopup(article);
  await expect(reopened.getByText('1 completed')).toBeVisible();
  await expect(reopened.getByText('1 failed')).toBeVisible();
  await expect(reopened.getByText('1 pending')).toBeVisible();
  release.resolve();
  await expect(reopened.getByText('2 completed')).toBeVisible();
  await expect(reopened.getByText('0 pending')).toBeVisible();
  await reopened.close();
  await article.getByRole('button', { name: 'Retry' }).click();
  await expect(article.getByText('译文 Missing.')).toBeVisible();
  const finished = await extension.openPopup(article);
  await expect(finished.getByText('3 completed')).toBeVisible();
  await expect(finished.getByText('0 failed')).toBeVisible();
  expect(sent).toEqual(['First.', 'Missing.', 'Last.', 'Missing.']);
});

test('A10 · a manual pause survives switching tabs and resumes only pending paragraphs', async ({ extension }) => {
  const article = await serial.openArticle(extension, '<p>First.</p><hr><p>Next.</p><hr><p>Last.</p>');
  const sent: string[] = [];
  const release = Promise.withResolvers<void>();
  serial.mockTranslations(extension, async ({ paragraphs }) => {
    const { id, text } = singleParagraph(paragraphs);
    sent.push(text);
    if (text === 'Next.') await release.promise;
    return [{ id, text: '译文 ' + text }];
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect.poll(() => sent).toEqual(['First.', 'Next.']);
  const pause = popup.getByRole('button', { name: 'Pause' });
  await expect(pause).toBeVisible();
  await pause.click();
  await expect(popup.getByText('Paused', { exact: true })).toBeVisible();
  release.resolve();
  await expect(popup.getByText('2 completed')).toBeVisible();
  await expect(popup.getByText('1 pending')).toBeVisible();
  await popup.close();
  const other = await extension.context.newPage();
  await other.bringToFront();
  const reopened = await extension.openPopup(article);
  await expect(reopened.getByText('Paused', { exact: true })).toBeVisible();
  await expect(article.getByText('译文 Next.')).toBeVisible();
  expect(sent).toEqual(['First.', 'Next.']);
  await reopened.getByRole('button', { name: 'Resume' }).click();
  await expect(reopened.getByText('3 completed')).toBeVisible();
  await expect(article.getByText('译文 Last.')).toBeVisible();
  expect(sent).toEqual(['First.', 'Next.', 'Last.']);
});

test('A10 · switching away twice holds further requests until returning to the article', async ({ extension }) => {
  const article = await serial.openArticle(extension, '<p>First.</p><hr><p>Next.</p><hr><p>Last.</p>');
  const sent: string[] = [];
  const first = Promise.withResolvers<void>();
  const next = Promise.withResolvers<void>();
  serial.mockTranslations(extension, async ({ paragraphs }) => {
    const { id, text } = singleParagraph(paragraphs);
    sent.push(text);
    if (text === 'First.') await first.promise;
    if (text === 'Next.') await next.promise;
    return [{ id, text: '译文 ' + text }];
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect.poll(() => sent).toEqual(['First.']);
  await popup.close();

  const other = await extension.context.newPage();
  for (const [text, release] of [['First.', first], ['Next.', next]] as const) {
    await other.bringToFront();
    release.resolve();
    await expect(article.getByText('译文 ' + text)).toBeVisible();
    // Let the other tab open its own panel while the article is inactive.
    const idle = await extension.openPopup(other);
    await expect(idle.getByRole('alert')).toContainText('Cannot access this page');
    expect(sent.at(-1)).toBe(text);
    await idle.close();
    await article.bringToFront();
    if (text === 'First.') await expect.poll(() => sent).toEqual(['First.', 'Next.']);
  }
  await expect(article.getByText('译文 Last.')).toBeVisible();
  expect(sent).toEqual(['First.', 'Next.', 'Last.']);
});

test('A12 · cancel keeps completed text, discards retries and late results, and still allows restore', async ({ extension }) => {
  const article = await serial.openArticle(extension, '<p>First.</p><hr><p>Failed.</p><hr><p>Late.</p><hr><p>Skipped.</p>');
  const sent: string[] = [];
  const release = Promise.withResolvers<void>();
  const aborted = Promise.withResolvers<void>();
  serial.mockTranslations(extension, async ({ paragraphs }, request) => {
    const { id, text } = singleParagraph(paragraphs);
    sent.push(text);
    if (text === 'Failed.') return [];
    if (text === 'Late.') {
      request.signal.addEventListener('abort', () => aborted.resolve());
      await release.promise;
    }
    return [{ id, text: '译文 ' + text }];
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect.poll(() => sent).toEqual(['First.', 'Failed.', 'Late.']);
  await expect(popup.getByText('Requests already sent may still incur charges.')).toBeVisible();
  await popup.getByRole('button', { name: 'Cancel' }).click();
  await expect(popup.getByText('Cancelled', { exact: true })).toBeVisible();
  await aborted.promise;
  await popup.close();
  const other = await extension.context.newPage();
  await other.bringToFront();
  release.resolve();
  const reopened = await extension.openPopup(article);
  await expect(reopened.getByText('1 completed')).toBeVisible();
  await expect(reopened.getByText('2 cancelled')).toBeVisible();
  await expect(reopened.getByRole('button', { name: 'Resume' })).toHaveCount(0);
  await expect(article.getByText('译文 First.')).toBeVisible();
  await expect(article.getByRole('button', { name: 'Retry' })).toHaveCount(0);
  await expect(article.getByText('译文 Late.')).toHaveCount(0);
  await reopened.getByRole('button', { name: 'Restore original' }).click();
  await expect(article.locator('body')).toHaveText('First.Failed.Late.Skipped.');
  await expect(reopened.getByRole('button', { name: 'Translate this page' })).toBeEnabled();
  expect(sent).toEqual(['First.', 'Failed.', 'Late.']);
});
