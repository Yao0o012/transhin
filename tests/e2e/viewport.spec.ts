import { expect, test } from './extension';
import { mockTranslations, openArticle, singleParagraph } from './reading';

test('B13 · translate the current screen, two screens ahead, then all remaining text without scrolling', async ({ extension }) => {
  const article = await openArticle(extension, `
    <style>
      body { margin: 0; height: 700vh }
      p { position: absolute; margin: 0; line-height: 20px }
    </style>
    <p style="bottom:-75vh">Just above.</p>
    <p style="top:220vh">Reading now.</p>
    <p hidden style="top:250vh">Private notes.</p>
    <p style="top:350vh">Half a screen ahead.</p>
    <p style="top:450vh">One and a half ahead.</p>
    <p style="top:550vh">Further down.</p>`);
  const original = await article.locator('body').innerHTML();
  const position = await article.evaluate(() => {
    window.scrollTo(0, innerHeight * 2);
    return scrollY;
  });
  const requests: string[][] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    requests.push(paragraphs.map(p => p.text));
    return paragraphs.map(({ id, text }) => ({ id, text: '译 ' + text }));
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(article.locator('p:visible')).toHaveText([
    'Just above.译 Just above.', 'Reading now.译 Reading now.', 'Half a screen ahead.译 Half a screen ahead.',
    'One and a half ahead.译 One and a half ahead.', 'Further down.译 Further down.',
  ]);
  expect(requests).toEqual([
    ['Reading now.'], ['Half a screen ahead.'], ['One and a half ahead.'], ['Just above.'], ['Further down.'],
  ]);
  expect(await article.evaluate(() => scrollY)).toBe(position);
  await popup.getByRole('button', { name: 'Restore original' }).click();
  await expect.poll(() => article.locator('body').innerHTML()).toBe(original);
});

test('B14 · jump, scroll back and resize during a request, then prefetch upwards from the new screen', async ({ extension }) => {
  const lines = Array.from({ length: 40 }, (_, index) => 'Long passage line ' + index + '.');
  const article = await openArticle(extension, `
    <style>
      body { display: flow-root; margin: 0; height: 5000px }
      p { margin: 0; line-height: 20px }
    </style>
    <p style="margin-top:200px">Started here.</p>
    <p style="margin-top:2380px">Two screens back.</p>
    <p style="margin-top:480px">${lines.join('<br>')}</p>
    <section><p style="margin-top:300px">Visible after resize.</p></section>
    <p style="margin-top:200px">Short distance below.</p>`);
  await article.setViewportSize({ width: 900, height: 400 });
  const original = await article.locator('body').innerHTML();
  const first = Promise.withResolvers<void>();
  const second = Promise.withResolvers<void>();
  const sent: string[] = [];
  mockTranslations(extension, async ({ paragraphs }) => {
    const { id, text } = singleParagraph(paragraphs);
    sent.push(text);
    if (sent.length === 1) await first.promise;
    if (sent.length === 2) await second.promise;
    return [{ id, text: '译 ' + sent.length }];
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect.poll(() => sent).toEqual(['Started here.']);
  await popup.close();
  for (const y of [4600, 3700]) {
    await article.evaluate(y => new Promise<void>(resolve => {
      window.addEventListener('scroll', () => resolve(), { once: true });
      window.scrollTo(0, y);
    }), y);
  }
  await article.setViewportSize({ width: 900, height: 600 });
  expect(await article.evaluate(() => [scrollY, innerHeight])).toEqual([3700, 600]);
  expect(sent).toEqual(['Started here.']);
  first.resolve();
  await expect(article.getByText('译 1')).toBeVisible();
  // Chromium compensates for the new translation above the reader's current passage.
  await expect.poll(() => article.evaluate(() => scrollY)).toBeGreaterThan(3700);
  second.resolve();
  await expect(article.getByText(/^译 \d$/)).toHaveCount(5);
  expect(sent).toEqual([
    'Started here.', lines.join(' '), 'Visible after resize.', 'Two screens back.', 'Short distance below.',
  ]);
  await expect(article.locator('p')).toHaveText([
    'Started here.译 1', 'Two screens back.译 4', lines.join('') + '译 2',
    'Visible after resize.译 3', 'Short distance below.译 5',
  ]);
  const reopened = await extension.openPopup(article);
  await reopened.getByRole('button', { name: 'Restore original' }).click();
  await expect.poll(() => article.locator('body').innerHTML()).toBe(original);
});

test('B14 · remeasure each passage when a translation moves later text below the screen', async ({ extension }) => {
  const article = await openArticle(extension, `
    <style>
      body { margin: 0; height: 3000px; line-height: 40px; overflow-anchor: none }
      p { margin: 0 }
    </style>
    <section>Earlier text.
      <article><p style="margin-top:1460px">Read here.</p></article>
      <p style="margin-top:330px">Moved below.</p>
      <p style="position:absolute;top:1740px">Still in view.</p>
    </section>`);
  await article.setViewportSize({ width: 900, height: 400 });
  await article.evaluate(() => window.scrollTo(0, 1500));
  const moving = article.locator('p').nth(1);
  await expect(moving).toBeInViewport();
  const sent: string[] = [];
  mockTranslations(extension, ({ paragraphs }) => paragraphs.map(({ id, text }) => {
    sent.push(text);
    return { id, text: '译 ' + text };
  }));
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(article.getByText(/^译 /)).toHaveCount(4);
  await expect(moving).not.toBeInViewport();
  expect(sent).toEqual(['Read here.', 'Still in view.', 'Moved below.', 'Earlier text.']);
});
