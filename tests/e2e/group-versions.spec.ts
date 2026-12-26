import { expect, test, type Extension } from './extension';
import { serial, mockTranslations, openArticle } from './reading';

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

test('C19/C24 · removing a queued position does not join the paragraphs on either side', async ({ extension }) => {
  const article = await serial.openArticle(extension,
    '<h1>Heading.</h1><p>First.</p><p>Withdrawn.</p><p>Next.</p><p>Last.</p>');
  const held = Promise.withResolvers<void>();
  const sent: string[][] = [];
  serial.mockTranslations(extension, async ({ paragraphs }) => {
    sent.push(paragraphs.map(p => p.text));
    if (sent.length === 1) await held.promise;
    return paragraphs.map(({ id, text }) => ({ id, text: '译 ' + text }));
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect.poll(() => sent).toEqual([['Heading.']]);
  await expect(panel.getByText('5 pending')).toBeVisible();
  await panel.close();
  await article.locator('p').nth(1).evaluate(node => node.remove());
  held.resolve();
  await expect(article.locator('p')).toHaveText(['First.译 First.', 'Next.译 Next.', 'Last.译 Last.']);
  const reopened = await extension.openPopup(article);
  await expect(reopened.getByText('4 completed')).toBeVisible();
  await expect(reopened.getByText('1 skipped')).toBeVisible();
  await expect(reopened.getByText('5 / 5')).toBeVisible();
  expect(sent).toEqual([['Heading.'], ['First.'], ['Next.', 'Last.']]);
});

test('C24 · resume retires CSS-hidden results, failures and queued text before cancelling a live group', async ({ extension }) => {
  const article = await serial.openArticle(extension, `
    <style></style><nav><a href="#topic" onclick="this.textContent='Visited'">Jump</a></nav>
    <p id="topic" style="display:flex">Kept.</p><p class="old">Old.</p><p class="old">Missing.</p>
    <hr><p class="old">Withdrawn.</p><p>Next.</p><p>Last.</p><input aria-label="Draft">`);
  await article.getByLabel('Draft').fill('Private draft');
  const first = Promise.withResolvers<void>();
  const late = Promise.withResolvers<void>();
  const sent: string[][] = [];
  let pending: AbortSignal | undefined;
  serial.mockTranslations(extension, async ({ paragraphs }, request) => {
    sent.push(paragraphs.map(p => p.text));
    if (sent.length === 1) await first.promise;
    else {
      pending = request.signal;
      await late.promise;
    }
    return paragraphs.filter(p => p.text !== 'Missing.').map(({ id, text }) => ({ id, text: '译 ' + text }));
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  const original = ['Kept.', 'Old.', 'Missing.'];
  await expect.poll(() => sent).toEqual([original]);
  await panel.getByRole('button', { name: 'Pause' }).click();
  await expect(panel.getByRole('heading', { name: 'Paused' })).toBeVisible();
  first.resolve();
  await expect(panel.getByText('2 completed')).toBeVisible();
  await expect(panel.getByText('1 failed')).toBeVisible();
  await expect(article.getByRole('button', { name: 'Retry' })).toBeVisible();
  await article.evaluate(() => {
    // CSSOM changes need not produce a DOM mutation, resize or transition event.
    document.querySelector('style')!.sheet!.insertRule('.old { display:none }');
  });
  await panel.getByRole('button', { name: 'Resume' }).click();
  await expect.poll(() => sent).toEqual([original, ['Next.', 'Last.']]);
  await expect(panel.getByText('3 skipped')).toBeVisible();
  await expect(panel.getByText('0 failed')).toBeVisible();
  await expect(article.locator('.old')).toHaveText(['Old.', 'Missing.', 'Withdrawn.']);
  await panel.getByRole('button', { name: 'Cancel' }).click();
  await expect.poll(() => pending?.aborted).toBe(true);
  late.resolve();
  await expect(panel.getByText('2 cancelled')).toBeVisible();
  await expect(panel.getByText('1 completed')).toBeVisible();
  await expect(article.locator('#topic')).toHaveCSS('flex-wrap', 'wrap');
  await expect(article.locator('p')).toHaveText(['Kept.译 Kept.', 'Old.', 'Missing.', 'Withdrawn.', 'Next.', 'Last.']);
  await panel.getByRole('button', { name: 'Restore original' }).click();
  await expect(panel.getByRole('button', { name: 'Translate this page' })).toBeEnabled();
  await expect(article.locator('#topic')).toHaveText('Kept.');
  await expect(article.locator('#topic')).toHaveCSS('flex-wrap', 'nowrap');
  await expect(article.getByLabel('Draft')).toHaveValue('Private draft');
  await panel.close();
  await article.getByRole('link', { name: 'Jump' }).click();
  await expect(article).toHaveURL(/#topic$/);
  await expect(article.getByRole('link', { name: 'Visited' })).toBeVisible();
  expect(sent).toEqual([original, ['Next.', 'Last.']]);
});

test('C22 · a version hidden by a CSS rule at write-back can settle again when revealed', async ({ extension }) => {
  const article = await openArticle(extension, '<style></style><p>First.</p><p class="middle">Second.</p><p>Last.</p>');
  const release = Promise.withResolvers<void>();
  const sent: string[][] = [];
  mockTranslations(extension, async ({ paragraphs }) => {
    sent.push(paragraphs.map(p => p.text));
    await release.promise;
    return paragraphs.map(({ id, text }) => ({ id, text: '译 ' + sent.length + ' ' + text }));
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  const original = ['First.', 'Second.', 'Last.'];
  await expect.poll(() => sent).toEqual([original]);
  await article.evaluate(() => document.querySelector('style')!.sheet!.insertRule('.middle { display:none }'));
  release.resolve();
  await expect(panel.getByText('2 completed')).toBeVisible();
  await expect(panel.getByText('1 skipped')).toBeVisible();
  await expect(article.locator('p')).toHaveText(['First.译 1 First.', 'Second.', 'Last.译 1 Last.']);
  await article.locator('.middle').evaluate(p => p.removeAttribute('class'));
  await expect(panel.getByText('3 completed')).toBeVisible();
  await expect(panel.getByText('3 / 3')).toBeVisible();
  await expect(article.locator('p')).toHaveText(['First.译 1 First.', 'Second.译 2 Second.', 'Last.译 1 Last.']);
  expect(sent).toEqual([original, ['Second.']]);
});

test('C24 · a CSS change detected before dispatch leaves the queued position eligible on reveal', async ({ extension }) => {
  const article = await serial.openArticle(extension, '<style></style><h1>Heading.</h1><p>First.</p><p>Last.</p>');
  const release = Promise.withResolvers<void>();
  const sent: string[][] = [];
  serial.mockTranslations(extension, async ({ paragraphs }) => {
    sent.push(paragraphs.map(p => p.text));
    await release.promise;
    return paragraphs.map(({ id, text }) => ({ id, text: '译 ' + text }));
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect.poll(() => sent).toEqual([['Heading.']]);
  await expect(panel.getByText('3 pending')).toBeVisible();
  await article.evaluate(() => document.querySelector('style')!.sheet!.insertRule('p { display:none }'));
  release.resolve();
  await expect(panel.getByText('2 skipped')).toBeVisible();
  await expect(panel.getByText('1 completed')).toBeVisible();
  expect(sent).toEqual([['Heading.']]);
  await article.locator('style').evaluate(node => node.remove());
  await expect(panel.getByText('3 completed')).toBeVisible();
  await expect(panel.getByText('3 / 3')).toBeVisible();
  await expect(article.locator('p')).toHaveText(['First.译 First.', 'Last.译 Last.']);
  expect(sent).toEqual([['Heading.'], ['First.'], ['Last.']]);
});

test('C19/C22/C31 · withdraw a prepared group when a paragraph disappears before dispatch', async ({ extension }) => {
  const article = await serial.openArticle(extension, '<h1>Intro.</h1><p id="stale">Withdraw this.</p><p>Active.</p>');
  const gate = Promise.withResolvers<void>();
  const sent: string[][] = [];
  serial.mockTranslations(extension, async ({ paragraphs }) => {
    sent.push(paragraphs.map(item => item.text));
    await gate.promise;
    return paragraphs.map(({ id, text }) => ({ id, text: '译 ' + text }));
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect.poll(() => sent).toEqual([['Intro.']]);
  let beforeHide = -1;
  await article.route('https://reader.test/hidden', route => {
    beforeHide = sent.length;
    return route.fulfill({ body: 'ok' });
  });
  await article.evaluate(() => {
    const heading = document.querySelector('h1')!;
    const observer = new MutationObserver(() => {
      if (heading.textContent === 'Intro.') return;
      observer.disconnect();
      document.getElementById('stale')!.hidden = true;
      // Report the ordering before the page yields to the next extension message.
      const report = new XMLHttpRequest();
      report.open('GET', '/hidden', false);
      report.send();
    });
    observer.observe(heading, { childList: true, subtree: true });
  });
  gate.resolve();
  await expect(panel.getByText('2 completed')).toBeVisible();
  await expect(panel.getByText('1 skipped')).toBeVisible();
  expect(beforeHide).toBe(1);
  expect(sent).toEqual([['Intro.'], ['Active.']]);
  await expect(article.locator('p')).toHaveText(['Withdraw this.', 'Active.译 Active.']);
});

test('C22/C24 · idle CSSOM changes retire and reveal completed and failed paragraphs without resending', async ({ extension }) => {
  const article = await openArticle(extension, '<style></style><p>Read text.</p><p>Try again.</p>');
  const sent: string[][] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    sent.push(paragraphs.map(item => item.text));
    return [{ id: paragraphs[0]!.id, text: '阅读文字。' }];
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(panel.getByText('1 completed')).toBeVisible();
  await expect(panel.getByText('1 failed')).toBeVisible();
  await article.evaluate(() => {
    const sheet = document.querySelector('style')!.sheet!;
    sheet.insertRule('p:first-of-type { display: none }');
    sheet.insertRule('p:last-of-type { visibility: hidden }');
  });
  await expect(panel.getByText('2 skipped')).toBeVisible();
  await expect(article.locator('p')).toHaveText(['Read text.', 'Try again.']);
  await article.evaluate(() => {
    const sheet = document.querySelector('style')!.sheet!;
    sheet.deleteRule(0);
    sheet.deleteRule(0);
  });
  await expect(panel.getByText('1 completed')).toBeVisible();
  await expect(panel.getByText('1 failed')).toBeVisible();
  await expect(panel.getByText('2 / 2')).toBeVisible();
  await expect(article.locator('p').first()).toHaveText('Read text.阅读文字。');
  await expect(article.getByRole('button', { name: 'Retry' })).toBeVisible();
  expect(sent).toEqual([['Read text.', 'Try again.']]);
});

test('C22/C24 · idle CSSOM hiding only a nested source withdraws its orphaned translation', async ({ extension }) => {
  const article = await openArticle(extension, '<style></style><p><em>Read text.</em></p>');
  const sent: string[][] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    sent.push(paragraphs.map(p => p.text));
    return paragraphs.map(({ id }) => ({ id, text: '阅读文字。' }));
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(panel.getByText('1 completed')).toBeVisible();
  await article.evaluate(() => document.querySelector('style')!.sheet!.insertRule('p > em { display: none }'));
  await expect(panel.getByText('1 skipped')).toBeVisible({ timeout: 1800 });
  await expect(article.locator('p')).toHaveText('Read text.');
  await article.evaluate(() => document.querySelector('style')!.sheet!.deleteRule(0));
  await expect(panel.getByText('1 completed')).toBeVisible();
  await expect(panel.getByText('1 / 1')).toBeVisible();
  await expect(article.locator('p')).toHaveText('Read text.阅读文字。');
  expect(sent).toEqual([['Read text.']]);
});

test('C22/C23 · rewriting a replacement cannot inherit a removed neighbour’s translation', async ({ extension }) => {
  await rewriteReplacement(extension, false);
});

test('C22/C23 · rewriting a replacement after deleting its neighbour cannot inherit that neighbour’s translation', async ({ extension }) => {
  await rewriteReplacement(extension, true);
});

async function translatedGroups(extension: Extension, copies: number) {
  const article = await openArticle(extension, '<p>First.</p><p>Second.</p><p>Third.</p>'.repeat(copies));
  const sent: string[][] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    sent.push(paragraphs.map(p => p.text));
    return paragraphs.map(({ id, text }) => ({ id, text: '译' + sent.length + text }));
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(panel.getByText(copies * 3 + ' completed')).toBeVisible();
  return { article, sent, panel };
}

async function rewriteReplacement(extension: Extension, cloneFirst: boolean) {
  const { article, sent, panel } = await translatedGroups(extension, 1);
  await article.evaluate(cloneFirst => {
    const paragraphs = document.querySelectorAll('p');
    if (!cloneFirst) paragraphs[1]!.remove();
    const copy = paragraphs[2]!.cloneNode(true);
    paragraphs[2]!.replaceWith(copy);
    if (cloneFirst) paragraphs[1]!.remove();
    // Reuse the removed paragraph's words at the third position, in the
    // very same mutation batch. The original second position is gone.
    copy.textContent = 'Second.';
  }, cloneFirst);
  await expect(panel.getByText('2 skipped')).toBeVisible();
  await expect(panel.getByText('2 completed')).toBeVisible();
  await expect(panel.getByText('4 / 4')).toBeVisible();
  await expect(article.locator('p')).toHaveText(['First.译1First.', 'Second.译2Second.']);
  expect(sent).toEqual([['First.', 'Second.', 'Third.'], ['Second.']]);
}

for (const { scenario, copies, cloneFirst, replacements } of [
  { scenario: 'appending after the last replacement', copies: 1, cloneFirst: false, replacements: 1 },
  { scenario: 'deleting a neighbour after replacement', copies: 2, cloneFirst: true, replacements: 1 },
  { scenario: 'a second in-place replacement', copies: 1, cloneFirst: true, replacements: 2 },
]) {
  test('C22/C23 · ' + scenario + ' only sends the new paragraph', async ({ extension }) => {
    const { article, sent, panel } = await translatedGroups(extension, copies);
    await article.evaluate(({ cloneFirst, replacements }) => {
      const paragraphs = document.querySelectorAll('p');
      if (!cloneFirst) paragraphs[1]!.remove();
      let paragraph = paragraphs[2]!;
      for (let i = 0; i < replacements; i++) {
        const copy = paragraph.cloneNode(true) as HTMLParagraphElement;
        paragraph.replaceWith(copy);
        paragraph = copy;
      }
      if (cloneFirst) paragraphs[1]!.remove();
      document.body.insertAdjacentHTML('beforeend', '<p>New text.</p>');
    }, { cloneFirst, replacements });
    const total = copies * 3 + 1;
    await expect(article.locator('p').last()).toHaveText('New text.译2New text.');
    await expect(article.locator('p').nth(1)).toHaveText('Third.译1Third.');
    await expect(panel.getByText('1 skipped')).toBeVisible();
    await expect(panel.getByText(total + ' / ' + total)).toBeVisible();
    expect(sent).toEqual([['First.', 'Second.', 'Third.'], ['New text.']]);
  });
}
