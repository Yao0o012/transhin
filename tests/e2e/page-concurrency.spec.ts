import { expect, test, type Extension } from './extension';
import { customModel } from './models';
import { serial, openArticle, translated, translationRequest, type Paragraph } from './reading';

type RequestItem = Paragraph & { formats: { id: string }[] };

async function reading(extension: Extension, count: number, model = customModel) {
  const sections = Array.from({ length: count }, (_, i) =>
    Array.from({ length: 4 }, (_, j) => `Chapter ${i + 1}, part ${j + 1}.`));
  const article = await openArticle(extension, '<style>p{font:12px/14px sans-serif;margin:0}</style>'
    + sections.map(group => '<article>' + group.map(text => `<p><strong>${text}</strong></p>`).join('') + '</article>').join(''), model);
  await article.setViewportSize({ width: 1100, height: 1000 });
  let peak = 0;
  const closed: number[] = [];
  const calls: { items: RequestItem[]; send: (response: Response) => void }[] = [];
  extension.mockModel(model.baseUrl, async request => {
    const { paragraphs } = await translationRequest(request);
    return new Promise<Response>(send => {
      const index = calls.push({ items: paragraphs as RequestItem[], send }) - 1;
      peak = Math.max(peak, calls.length - closed.length);
      request.signal.addEventListener('abort', () => {
        closed.push(index);
        send(Response.error());
      });
    });
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  const finish = (index: number) => {
    const { items, send } = calls[index]!;
    send(translated(items.map(({ id, text, formats }) => ({
      id, text: '译' + text,
      formats: formats.map(format => ({ id: format.id, start: 0, end: text.length + 1 })),
    })).reverse()));
  };
  return { article, panel, sections, calls, closed, finish, get peak() { return peak; } };
}

test('D16/D20/D27 · a later multi-group batch displays and admits the fourth while the first remains in flight', async ({ extension }) => {
  const run = await reading(extension, 4);
  const { article, panel, sections, calls, closed, finish } = run;
  await expect.poll(() => calls.length).toBe(3);
  await expect(panel.getByText('16 pending')).toBeVisible();
  expect(calls.map(call => call.items.map(item => item.text))).toEqual(sections.slice(0, 3));
  await panel.close();
  finish(1);
  const translatedText = (index: number) => sections[index]!.map(text => text + '译' + text);
  await expect(article.locator('p')).toHaveText([...sections[0]!, ...translatedText(1), ...sections.slice(2).flat()]);
  await expect.poll(() => calls.length).toBe(4);
  expect(calls[3]!.items.map(item => item.text)).toEqual(sections[3]);
  expect(closed).toEqual([1]);
  expect(run.peak).toBe(3);
  const reopened = await extension.openPopup(article);
  await expect(reopened.getByText('4 / 16')).toBeVisible();
  await expect(reopened.getByText('12 pending')).toBeVisible();
  for (const [index, completed] of [[3, 8], [2, 12], [0, 16]] as const) {
    finish(index);
    await expect(article.locator('article').nth(index).locator('p')).toHaveText(translatedText(index));
    await expect(reopened.getByText(`${completed} completed`, { exact: true })).toBeVisible();
    await expect(reopened.getByText(`${16 - completed} pending`, { exact: true })).toBeVisible();
  }
  expect(calls).toHaveLength(4);
  expect(new Set(calls.flatMap(call => call.items.map(item => item.id))).size).toBe(16);
  for (const { items } of calls) expect(items.map(item => item.group)).toEqual([1, 1, 1, 2]);
  await expect(article.locator('p')).toHaveText([0, 1, 2, 3].flatMap(translatedText));
  await expect(article.locator('p [data-transhin] strong')).toHaveText(sections.flat().map(text => '译' + text));
});

test('D20/D27 · a rejected batch frees just its own slot and cancellation closes every pending connection', async ({ extension }) => {
  const run = await reading(extension, 6);
  const { article, panel, calls, closed, sections, finish } = run;
  await expect.poll(() => calls.length).toBe(3);
  await article.locator('article').nth(1).locator('p').first().evaluate(node => node.remove());
  await expect(panel.getByText('1 skipped')).toBeVisible();
  calls[1]!.send(new Response(null, { status: 400 }));
  await expect(panel.getByText('3 failed')).toBeVisible();
  await expect(panel.getByText('4 / 24')).toBeVisible();
  await expect(panel.getByText('20 pending')).toBeVisible();
  await expect(article.getByRole('button', { name: 'Retry' })).toHaveCount(3);
  await expect.poll(() => calls.length).toBe(4);
  expect(closed).toEqual([1]);
  finish(0);
  await expect.poll(() => calls.length).toBe(5);
  expect(calls.map(call => call.items.map(item => item.text))).toEqual(sections.slice(0, 5));
  await expect(panel.getByText('8 / 24')).toBeVisible();
  await expect(panel.getByText('16 pending')).toBeVisible();
  await panel.getByRole('button', { name: 'Cancel' }).click();
  await expect.poll(() => closed.toSorted()).toEqual([0, 1, 2, 3, 4]);
  await expect(panel.getByText('16 cancelled')).toBeVisible();
  await expect(article.getByRole('button', { name: 'Retry' })).toHaveCount(0);
  await expect(article.locator('p [data-transhin] strong')).toHaveText(sections[0]!.map(text => '译' + text));
  await panel.getByRole('button', { name: 'Restore original' }).click();
  await expect(article.locator('p')).toHaveText([...sections[0]!, ...sections[1]!.slice(1), ...sections.slice(2).flat()]);
  expect(calls).toHaveLength(5);
  expect(run.peak).toBe(3);
});

test('D21 · loopback uses one connection per page by default and respects a pause between batches', async ({ extension }) => {
  const run = await reading(extension, 2, serial.model);
  const { article, panel, calls, sections, finish } = run;
  await expect.poll(() => calls.length).toBe(1);
  await panel.getByRole('button', { name: 'Pause' }).click();
  await expect(panel.getByRole('heading', { name: 'Paused' })).toBeVisible();
  finish(0);
  await expect(panel.getByText('4 completed')).toBeVisible();
  await expect(panel.getByText('4 pending')).toBeVisible();
  await expect(article.locator('article').last().locator('p')).toHaveText(sections[1]!);
  expect(calls).toHaveLength(1);
  await panel.getByRole('button', { name: 'Resume' }).click();
  await expect.poll(() => calls.length).toBe(2);
  finish(1);
  await expect(panel.getByText('8 / 8')).toBeVisible();
  await expect(article.locator('p')).toHaveText(sections.flat().map(text => text + '译' + text));
  expect(run.peak).toBe(1);
});

test('D20/D21 · a requested single retry takes the next free slot ahead of new page text', async ({ extension }) => {
  const { article, panel, calls, finish } = await reading(extension, 5);
  await expect.poll(() => calls.length).toBe(3);
  const failed = calls[0]!.items[1]!;
  calls[0]!.send(translated(calls[0]!.items.filter(item => item !== failed).map(({ id, text }) => ({ id, text: '译' + text }))));
  await expect.poll(() => calls.length).toBe(4);
  await article.evaluate(() => document.body.insertAdjacentHTML('afterbegin', '<aside><strong>New chapter.</strong></aside>'));
  await expect(panel.getByText('17 pending')).toBeVisible();
  await panel.close();
  await article.getByRole('button', { name: 'Retry' }).click();
  await expect(article.getByText('Retrying…')).toBeVisible();
  expect(calls).toHaveLength(4);
  finish(2);
  await expect.poll(() => calls.length).toBe(5);
  expect(calls[4]!.items.map(item => item.text)).toEqual([failed.text]);
  expect(calls[4]!.items[0]!.id).not.toBe(failed.id);
  finish(4);
  await expect.poll(() => calls.length).toBe(6);
  expect(calls[5]!.items.map(item => item.text)).toEqual(['New chapter.']);
  const reopened = await extension.openPopup(article);
  await expect(reopened.getByText('8 completed')).toBeVisible();
  await expect(reopened.getByText('0 failed')).toBeVisible();
  await reopened.getByRole('button', { name: 'Cancel' }).click();
});
