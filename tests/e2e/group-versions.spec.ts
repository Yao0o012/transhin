import { expect, test } from './extension';
import { mockTranslations, openArticle } from './reading';

test('C22 · an edited paragraph and a hidden paragraph discard their own in-flight results', async ({ extension }) => {
  const article = await openArticle(extension, '<p>First.</p><p>Second.</p><p>Third.</p>');
  const group = Promise.withResolvers<void>();
  const changed = Promise.withResolvers<void>();
  const sent: string[][] = [];
  mockTranslations(extension, async ({ paragraphs }) => {
    sent.push(paragraphs.map(item => item.text));
    if (sent.length === 1) await group.promise;
    if (sent.length === 2) await changed.promise;
    return paragraphs.map(({ id, text }) => ({ id, text: '译 ' + sent.length + ' ' + text })).reverse();
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  const original = ['First.', 'Second.', 'Third.'];
  await expect.poll(() => sent).toEqual([original]);
  const clock = await extension.context.newCDPSession(article);
  await clock.send('Emulation.setVirtualTimePolicy', { policy: 'pause' });
  const advance = async (budget: number) => {
    const expired = new Promise<void>(resolve => clock.once('Emulation.virtualTimeBudgetExpired', () => resolve()));
    await clock.send('Emulation.setVirtualTimePolicy', { policy: 'advance', budget });
    await expired;
  };
  const paragraphs = article.locator('p');
  await article.evaluate(() => {
    const items = document.querySelectorAll('p');
    items[1]!.textContent = 'Revised.';
    items[2]!.hidden = true;
  });
  await expect(panel.getByText('2 skipped')).toBeVisible();
  group.resolve();
  await expect(panel.getByText('3 / 3')).toBeVisible();
  await expect(panel.getByText('1 completed')).toBeVisible();
  await expect(paragraphs).toHaveText(['First.译 1 First.', 'Revised.', 'Third.']);
  await advance(999);
  expect(sent).toEqual([original]);
  await advance(1);
  await expect.poll(() => sent).toEqual([original, ['Revised.']]);
  await expect(panel.getByText('3 / 4')).toBeVisible();
  await expect(panel.getByText('1 pending')).toBeVisible();
  changed.resolve();
  await expect(panel.getByText('2 completed')).toBeVisible();
  await paragraphs.last().evaluate(node => node.removeAttribute('hidden'));
  await advance(1000);
  await expect(panel.getByText('3 completed')).toBeVisible();
  await expect(panel.getByText('1 skipped')).toBeVisible();
  await expect(panel.getByText('4 / 4')).toBeVisible();
  expect(sent).toEqual([original, ['Revised.'], ['Third.']]);
  await expect(paragraphs).toHaveText(['First.译 1 First.', 'Revised.译 2 Revised.', 'Third.译 3 Third.']);
  await panel.getByRole('button', { name: 'Restore original' }).click();
  await expect(paragraphs).toHaveText(['First.', 'Revised.', 'Third.']);
});

test('C22/C24 · resume sends only the latest command and handles a returning version by itself', async ({ extension }) => {
  const article = await openArticle(extension, '<p>Start.</p><p>Run <code>old</code>.</p><p>Last.</p>');
  const initial = Promise.withResolvers<void>();
  const sent: string[][] = [];
  mockTranslations(extension, async ({ paragraphs }) => {
    sent.push(paragraphs.map(p => p.text));
    if (sent.length === 1) await initial.promise;
    return paragraphs.map(({ id, text }) => ({ id, text: '译 ' + sent.length + ' ' + text }));
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  const original = ['Start.', 'Run [[CODE_0]].', 'Last.'];
  await expect.poll(() => sent).toEqual([original]);
  await panel.getByRole('button', { name: 'Pause' }).click();
  await expect(panel.getByRole('heading', { name: 'Paused' })).toBeVisible();
  await panel.close();
  const other = await extension.context.newPage();
  await other.bringToFront();
  await article.evaluate(() => {
    document.querySelector('code')!.textContent = 'draft';
    document.querySelectorAll('p')[2]!.hidden = true;
  });
  initial.resolve();
  const paragraphs = article.locator('p');
  await expect(paragraphs).toHaveText(['Start.译 1 Start.', 'Run draft.', 'Last.']);
  await article.evaluate(() => {
    document.querySelector('code')!.textContent = 'final';
    document.querySelectorAll('p')[2]!.hidden = false;
    document.body.insertAdjacentHTML('beforeend', '<p>New.</p>');
  });
  const reopened = await extension.openPopup(article);
  await expect(reopened.getByRole('heading', { name: 'Paused' })).toBeVisible();
  await expect(reopened.getByText('3 pending')).toBeVisible();
  expect(sent).toEqual([original]);
  await reopened.getByRole('button', { name: 'Resume' }).click();
  await expect(reopened.getByText('4 completed')).toBeVisible();
  expect(sent).toEqual([original, ['Run [[CODE_0]].'], ['Last.'], ['New.']]);
  await expect(paragraphs).toHaveText(['Start.译 1 Start.', 'Run final.译 2 Run final.', 'Last.译 3 Last.', 'New.译 4 New.']);
});
