import { expect, test } from './extension';
import { mockTranslations, openArticle } from './reading';

test('A08/A10 · progress survives closing the popup and reflects late results and retries', async ({ extension }) => {
  const article = await openArticle(extension, '<p>First.</p><p>Missing.</p><p>Last.</p>');
  const sent: string[] = [];
  const release = Promise.withResolvers<void>();
  mockTranslations(extension, async ({ paragraphs }) => {
    const { id, text } = paragraphs[0]!;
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
  const article = await openArticle(extension, '<p>First.</p><p>Next.</p><p>Last.</p>');
  const sent: string[] = [];
  const release = Promise.withResolvers<void>();
  mockTranslations(extension, async ({ paragraphs }) => {
    const { id, text } = paragraphs[0]!;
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
