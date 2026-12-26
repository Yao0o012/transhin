// B24: advance the renderer's clock at the browser boundary. The background,
// extension messaging, model service, authorization and real selections remain live.
import { expect, test } from './extension';
import { customModel } from './models';
import { selectionArticle, selectionButton, selectionResult } from './selection';

test('B24 · a selection retries after 500 ms and drops its next retry if the source changes', async ({ extension }) => {
  const page = await selectionArticle(extension, '<p>Original text.</p>');
  const release = Promise.withResolvers<void>();
  const sent: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const input = JSON.parse((await request.json()).messages[1].content);
    sent.push(input.text);
    await release.promise;
    if (sent.length < 3) return new Response(null, { status: 504 });
    return selectionResult(input, 'Stale result.');
  });
  const clock = await extension.context.newCDPSession(page);
  async function advance(budget: number) {
    const expired = new Promise<void>(resolve => {
      clock.once('Emulation.virtualTimeBudgetExpired', () => resolve());
    });
    await clock.send('Emulation.setVirtualTimePolicy', { policy: 'advance', budget });
    await expired;
  }
  await page.locator('p').selectText();
  await selectionButton(page).click();
  await expect.poll(() => sent.length).toBe(1);
  await clock.send('Emulation.setVirtualTimePolicy', { policy: 'pause' });
  release.resolve();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Waiting to retry');
  await advance(499);
  expect(sent).toHaveLength(1);
  await advance(1);
  await expect.poll(() => sent.length).toBe(2);
  await expect(dialog).toContainText('Waiting to retry');
  await advance(999);
  await page.locator('p').evaluate(p => { p.textContent = 'Edited text.'; });
  await advance(3000);
  await expect(dialog).toHaveCount(0);
  expect(sent).toEqual(['Original text.', 'Original text.']);
});
