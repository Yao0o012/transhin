import { expect, test } from './extension';
import { serial, mockTranslations, openArticle, singleParagraph } from './reading';

test('B13/C18 · group within the current screen, two screens ahead, then the remaining text without scrolling', async ({ extension }) => {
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
    ['Reading now.'], ['Half a screen ahead.', 'One and a half ahead.'], ['Just above.'], ['Further down.'],
  ]);
  await expect(popup.getByText('5 completed')).toBeVisible();
  expect(await article.evaluate(() => scrollY)).toBe(position);
  await popup.getByRole('button', { name: 'Restore original' }).click();
  await expect.poll(() => article.locator('body').innerHTML()).toBe(original);
});

test('C17/C18 · offscreen grouping stops at the next ranked passage and at hidden inline controls', async ({ extension }) => {
  const article = await openArticle(extension, `
    <style>body { margin: 0 } p, aside { position: absolute; margin: 0 }</style>
    <article>
      <p style="top:310vh">First.</p>
      <p style="top:330vh">Second.</p>
      <p style="top:350vh"><span>Third.<button hidden>PRIVATE</button></span></p>
      <p style="top:340vh">Fourth.</p>
      <p style="top:380vh">Fifth.</p>
      <p style="top:360vh">Sixth.</p>
      <p style="top:370vh">Seventh.</p>
      <p style="top:390vh">Eighth.</p>
      <p style="top:400vh"><span><em hidden>PRIVATE</em>Ninth.</span></p>
    </article>
    <aside style="top:320vh">Separate note.</aside>`);
  const requests: string[][] = [];
  const groups: (number | undefined)[][] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    requests.push(paragraphs.map(p => p.text));
    groups.push(paragraphs.map(p => p.group));
    return paragraphs.map(({ id, text }) => ({ id, text: '译 ' + text }));
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(popup.getByText('10 completed')).toBeVisible();
  // The note outranks Second, and Fourth outranks Third. Start the three-item
  // group at Sixth, extend at both ends and restore document order.
  expect(requests).toEqual([
    ['First.'], ['Separate note.'], ['Second.'], ['Fourth.'], ['Third.'], ['Fifth.', 'Sixth.', 'Seventh.', 'Eighth.'],
    ['Ninth.'],
  ]);
  expect(groups[5]).toEqual([1, 1, 1, 2]);
  await expect(article.locator('p, aside')).toHaveText([
    'First.译 First.', 'Second.译 Second.', 'Third.PRIVATE译 Third.', 'Fourth.译 Fourth.',
    'Fifth.译 Fifth.', 'Sixth.译 Sixth.', 'Seventh.译 Seventh.', 'Eighth.译 Eighth.', 'PRIVATENinth.译 Ninth.',
    'Separate note.译 Separate note.',
  ]);
  expect(await article.evaluate(() => scrollY)).toBe(0);
});

test('C18 · after an anchor jump, reverse scroll and resize, prefetch upwards in document order', async ({ extension }) => {
  const article = await serial.openArticle(extension, `
    <style>
      body { height: 6000px; margin: 0; overflow-anchor: none }
      article { position: absolute; top: 1000px }
      p { margin: 0; line-height: 20px }
    </style>
    <article>
      <p>Start here.</p><p>Continue here.</p>
      <p style="margin-top:1000px">Furthest above.</p>
      <p style="margin-top:440px">Closer above.</p>
      <p style="margin-top:300px">Just above.</p>
      <p style="margin-top:240px">Read here.</p>
      <p style="margin-top:340px">Visible after resize.</p>
      <p style="margin-top:110px">Moved below.</p>
    </article>
    <div id="end" style="position:absolute;top:4600px"></div>`);
  await article.setViewportSize({ width: 900, height: 400 });
  await article.evaluate(() => window.scrollTo(0, 1000));
  const requests: string[][] = [];
  const first = Promise.withResolvers<void>();
  const second = Promise.withResolvers<void>();
  serial.mockTranslations(extension, async ({ paragraphs }) => {
    requests.push(paragraphs.map(p => p.text));
    if (requests.length === 1) await first.promise;
    if (requests.length === 2) await second.promise;
    return paragraphs.map(({ id, text }) => ({ id, text: '译 ' + text }));
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  const start = ['Start here.', 'Continue here.'];
  await expect.poll(() => requests).toEqual([start]);
  await popup.close();
  await article.evaluate(() => { location.hash = 'end'; });
  await expect.poll(() => article.evaluate(() => scrollY)).toBe(4600);
  await article.evaluate(() => new Promise<void>(resolve => {
    window.addEventListener('scroll', () => resolve(), { once: true });
    window.scrollTo(0, 3000);
  }));
  const paragraphs = article.locator('p');
  await expect(paragraphs.nth(6)).not.toBeInViewport();
  await article.setViewportSize({ width: 900, height: 600 });
  await expect(paragraphs.last()).toBeInViewport();
  expect(requests).toEqual([start]);
  first.resolve();
  const visible = ['Read here.', 'Visible after resize.'];
  await expect.poll(() => requests).toEqual([start, visible]);
  await expect(paragraphs.last()).not.toBeInViewport();
  await expect(article.getByText(/^译 /)).toHaveCount(2);
  second.resolve();
  await expect(article.getByText(/^译 /)).toHaveCount(8);
  const above = ['Furthest above.', 'Closer above.', 'Just above.'];
  expect(requests).toEqual([start, visible, above, ['Moved below.']]);
  await expect(paragraphs).toHaveText([...start, ...above, ...visible, 'Moved below.'].map(text => text + '译 ' + text));
  expect(await article.evaluate(() => scrollY)).toBe(3000);
  const reopened = await extension.openPopup(article);
  await expect(reopened.getByText('8 / 8')).toBeVisible();
  await expect(reopened.getByText('8 completed')).toBeVisible();
});

test('B14 · jump, scroll back and resize during a request, then prefetch upwards from the new screen', async ({ extension }) => {
  const lines = Array.from({ length: 40 }, (_, index) => 'Long passage line ' + index + '.');
  const article = await serial.openArticle(extension, `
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
  serial.mockTranslations(extension, async ({ paragraphs }) => {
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
  const article = await serial.openArticle(extension, `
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
  serial.mockTranslations(extension, ({ paragraphs }) => paragraphs.map(({ id, text }) => {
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

for (const slots of [1, 3]) {
  test(`D19 · after a jump, reversal, resize and translation reflow, refill ${slots} held slot(s) from the new screen`, async ({ extension }) => {
    const first = Array.from({ length: slots }, (_, i) => 'Opening ' + i + '.');
    const article = await openArticle(extension, `
      <style>
        body { margin:0; height:6000px; overflow-anchor:none }
        p { margin:0; line-height:20px }
      </style>
      ${first.map(text => '<article><p>' + text + '</p></article>').join('')}
      <p style="margin-top:${1000 - 20 * slots}px">Distant.</p>
      <p style="margin-top:1180px">Above.</p>
      <p style="margin-top:430px">Immediately above.</p>
      <p style="margin-top:410px">On screen.</p>
      <p style="margin-top:310px">After resize.</p>
      <p style="margin-top:155px">Displaced.</p>
      <div id="end" style="position:absolute;top:4600px"></div>`, slots === 1 ? serial.model : undefined);
    await article.setViewportSize({ width: 900, height: 400 });
    const batches: string[][] = [];
    const holds = first.map(() => Promise.withResolvers<void>());
    mockTranslations(extension, async ({ paragraphs }) => {
      const index = batches.push(paragraphs.map(item => item.text)) - 1;
      await holds[index]?.promise;
      return paragraphs.map(({ id, text }) => ({ id, text: '译' + text }));
    }, slots === 1 ? serial.model : undefined);
    const panel = await extension.openPopup(article);
    await panel.getByRole('button', { name: 'Translate this page' }).click();
    await extension.answerPermission(true);
    try {
      await expect.poll(() => batches).toEqual(first.map(text => [text]));
      await panel.close();
      await article.evaluate(() => { location.hash = 'end'; });
      await expect.poll(() => article.evaluate(() => scrollY)).toBe(4600);
      await article.evaluate(() => new Promise<void>(resolve => {
        window.addEventListener('scroll', () => resolve(), { once: true });
        window.scrollTo(0, 3000);
      }));
      await expect(article.getByText('After resize.')).not.toBeInViewport();
      await article.setViewportSize({ width: 900, height: 600 });
      await expect(article.getByText('Displaced.')).toBeInViewport();
      expect(batches).toHaveLength(slots);
      // Free only one slot. Its translation pushes the last paragraph
      // below the screen but leaves it closer than the paragraphs above.
      holds.at(-1)!.resolve();
      await expect(article.getByText('译Distant.', { exact: true })).toHaveCount(1);
      await expect(article.locator('p').last()).not.toBeInViewport();
      expect(batches).toEqual([...first.map(text => [text]),
        ['On screen.', 'After resize.'], ['Above.', 'Immediately above.'], ['Displaced.'], ['Distant.']]);
      expect(await article.evaluate(() => scrollY)).toBe(3000);
    } finally {
      for (const hold of holds) hold.resolve();
    }
    const all = [...first, 'Distant.', 'Above.', 'Immediately above.', 'On screen.', 'After resize.', 'Displaced.'];
    await expect(article.locator('p')).toHaveText(all.map(text => text + '译' + text));
    const reopened = await extension.openPopup(article);
    await expect(reopened.getByText(`${all.length} completed`)).toBeVisible();
    expect(batches).toHaveLength(slots + 4);
  });
}
