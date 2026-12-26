import { expect, test } from './extension';
import { customModel } from './models';
import { openArticle, translated, singleParagraph, translationRequest } from './reading';

test('D26 · a temporary outage with Retry-After delays only the failed batch and releases its slot', async ({ extension }) => {
  const article = await openArticle(extension, '<p>First.</p><hr><p>Second.</p><hr><p>Third.</p><hr><p>Fourth.</p>');
  const calls: { text: string; id: string; time: number }[] = [];
  const failure = Promise.withResolvers<void>();
  const held = Promise.withResolvers<void>();
  extension.mockModel(customModel.baseUrl, async request => {
    const { id, text } = singleParagraph((await translationRequest(request)).paragraphs);
    const retry = calls.some(call => call.text === text);
    calls.push({ text, id, time: Date.now() });
    if (text === 'Second.' && !retry) {
      await failure.promise;
      return new Response(null, { status: 503, headers: { 'Retry-After': '2' } });
    }
    if (text === 'First.' || text === 'Third.') await held.promise;
    return translated([{ id, text: '译' + text }]);
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect.poll(() => calls.length).toBe(3);
  const start = Date.now();
  failure.resolve();
  await expect(article.locator('p').last()).toHaveText('Fourth.译Fourth.');
  await expect(article.locator('p').nth(1)).toHaveText('Second.译Second.');
  expect(calls.map(call => call.text)).toEqual(['First.', 'Second.', 'Third.', 'Fourth.', 'Second.']);
  expect(calls[3]!.time - start).toBeLessThan(2000);
  expect(calls[4]!.time - start).toBeGreaterThanOrEqual(2000);
  expect(new Set(calls.map(call => call.id)).size).toEqual(5);
  await expect(panel.getByText('2 pending')).toBeVisible();
  held.resolve();
  await expect(panel.getByText('4 completed')).toBeVisible();
});
