import { cacheEntries } from './cache';
import { expect, test } from './extension';
import { customModel } from './models';
import { serial, mockTranslations, openArticle, translated, translationRequest, singleParagraph } from './reading';

test('B18 · identical queued and later comments share a result but keep independent positions and commands', async ({ extension }) => {
  const article = await openArticle(extension, `
    <article><p>Run <code>one</code> here.</p></article>
    <article><p>Run  <code>one</code> here.</p></article>`);
  const sent: string[] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    const { id, text } = singleParagraph(paragraphs);
    sent.push(text);
    return [{ id, text: '命令 ' + sent.length + ' [[CODE_0]]' }];
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(popup.getByText('2 completed')).toBeVisible();
  expect(sent).toEqual(['Run [[CODE_0]] here.']);
  const comments = article.locator('p');
  const first = 'Run one here.命令 1 one';
  await expect(comments).toHaveText([first, first]);

  await article.evaluate(() => {
    document.querySelector('code')!.textContent = 'two';
    document.body.insertAdjacentHTML('beforeend', '<article><p>Run <code>one</code> here.</p></article>');
  });
  await expect(popup.getByText('4 / 4')).toBeVisible();
  await expect(popup.getByText('3 completed')).toBeVisible();
  await expect(popup.getByText('1 skipped')).toBeVisible();
  const originals = ['Run two here.', 'Run one here.', 'Run one here.'];
  const accepted = ['Run two here.命令 2 two', first, first];
  await expect(comments).toHaveText(accepted);
  expect(sent).toEqual(['Run [[CODE_0]] here.', 'Run [[CODE_0]] here.']);
  await expect.poll(async () => (await cacheEntries(popup)).map(entry => entry.value.text).sort())
    .toEqual([1, 2].map(n => JSON.stringify({ text: '命令 ' + n + ' [[CODE_0]]' })));

  // The two commands have distinct cache keys despite identical text on the wire.
  const usage = popup.getByRole('region', { name: 'This page', exact: true });
  await expect(usage).toContainText('Cache hits 0 · Queries 2');
  await popup.getByRole('button', { name: 'Restore original' }).click();
  await expect(comments).toHaveText(originals);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await expect(popup.getByText('3 completed')).toBeVisible();
  await expect(comments).toHaveText(accepted);
  await expect(usage).toContainText('Cache hits 2 · Queries 4');
  expect(sent).toHaveLength(2);
  await expect.poll(async () => (await cacheEntries(popup)).filter(({ value }) => value.used > value.written)).toHaveLength(2);
  const cached = await cacheEntries(popup);
  await popup.getByRole('button', { name: 'Restore original' }).click();
  await expect(comments).toHaveText(originals);
  await popup.close();

  // Disable persistent reuse. Use one slot to keep the service receipt order deterministic.
  const settings = await extension.context.newPage();
  await settings.goto(`chrome-extension://${extension.id}/options.html#usage`);
  await settings.getByRole('checkbox', { name: 'Local translation cache' }).uncheck();
  await expect(settings.getByText('Cache turned off.')).toBeVisible();
  await settings.getByLabel('Cloud requests').fill('1');
  await settings.getByLabel('Cloud requests').press('Enter');
  await expect(settings.getByText('Concurrency settings saved')).toBeVisible();
  await settings.close();
  const fresh = await extension.openPopup(article);
  await fresh.getByRole('button', { name: 'Translate this page' }).click();
  await expect(fresh.getByText('3 completed')).toBeVisible();
  await expect(comments).toHaveText(['Run two here.命令 3 two', 'Run one here.命令 4 one', 'Run one here.命令 4 one']);
  expect(sent).toEqual(Array(4).fill('Run [[CODE_0]] here.'));
  await expect(fresh.getByRole('region', { name: 'This page', exact: true })).toContainText('Cache hits 2 · Queries 4');
  expect(await cacheEntries(fresh)).toEqual(cached);
});

test('B17/B18 · an in-flight response still belongs to its original request when only a new recipient remains readable', async ({ extension }) => {
  const article = await openArticle(extension, '<article><p>Run <code>one</code> here.</p></article>');
  const sent: string[] = [];
  const held = Promise.withResolvers<void>();
  mockTranslations(extension, async ({ paragraphs }) => {
    const { id } = singleParagraph(paragraphs);
    sent.push(id);
    await held.promise;
    return [{ id, text: '运行 [[CODE_0]]' }];
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect.poll(() => sent.length).toBe(1);
  await article.evaluate(() => {
    const first = document.querySelector('article')!;
    first.after(first.cloneNode(true));
    first.hidden = true;
  });
  await expect(popup.getByText('1 / 2')).toBeVisible();
  held.resolve();
  await expect(popup.getByText('2 / 2')).toBeVisible();
  await expect(popup.getByText('1 skipped')).toBeVisible();
  await expect(article.locator('p')).toHaveText(['Run one here.', 'Run one here.运行 one']);
  expect(sent).toHaveLength(1);
  await article.locator('article').first().evaluate(node => node.removeAttribute('hidden'));
  await expect(popup.getByText('2 completed')).toBeVisible();
  await expect(article.locator('p')).toHaveText(['Run one here.运行 one', 'Run one here.运行 one']);
  expect(sent).toHaveLength(1);
});

test('B18/B20 · rebuilding an issue header and queued comment during a request preserves each position across scrolling', async ({ extension }) => {
  const header = '<header id="issue"><h1>Fix toolbar focus</h1></header>';
  const comment = '<article id="comment"><p>Review the changes.</p></article>';
  const article = await serial.openArticle(extension, header + '<main style="margin-top:300vh">' + comment + '</main>');
  const held = Promise.withResolvers<void>();
  const sent: string[] = [];
  serial.mockTranslations(extension, async ({ paragraphs }) => {
    const { id, text } = singleParagraph(paragraphs);
    sent.push(text);
    await held.promise;
    return [{ id, text: '译 ' + text }];
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect.poll(() => sent).toEqual(['Fix toolbar focus']);
  await popup.close();
  await article.evaluate(({ header, comment }) => {
    document.querySelector('header')!.outerHTML = header;
    document.querySelector('article')!.outerHTML = comment;
    document.body.insertAdjacentHTML('afterbegin', '<p>Earlier note.</p>');
    for (let i = 0; i < 3; i++) {
      window.scrollTo(0, document.body.scrollHeight);
      window.scrollTo(0, 0);
    }
  }, { header, comment });
  const reopened = await extension.openPopup(article);
  await expect(reopened.getByText('3 pending')).toBeVisible();
  await expect(reopened.getByText('0 / 3')).toBeVisible();
  held.resolve();
  await expect(reopened.getByText('3 completed')).toBeVisible();
  await expect(article.locator('h1, p')).toHaveText([
    'Earlier note.译 Earlier note.', 'Fix toolbar focus译 Fix toolbar focus', 'Review the changes.译 Review the changes.',
  ]);
  expect(sent).toEqual(['Fix toolbar focus', 'Earlier note.', 'Review the changes.']);
});

test('B18 · completed text recovers a removed translation and stops repairing repeated removals', async ({ extension }) => {
  const article = await openArticle(extension, '<header><h1>Fix toolbar focus</h1></header>');
  const sent: string[] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    const { id, text } = singleParagraph(paragraphs);
    sent.push(text);
    return [{ id, text: '修复焦点' }];
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  const title = article.getByRole('heading');
  await expect(title).toHaveText('Fix toolbar focus修复焦点');
  await article.getByText('修复焦点', { exact: true }).evaluate(node => node.remove());
  await expect(title).toHaveText('Fix toolbar focus修复焦点');
  await article.locator('header').evaluate(node => node.replaceWith(node.cloneNode(true)));
  await expect(popup.getByText('Waiting for new text')).toBeVisible();
  await expect(popup.getByText('1 / 1')).toBeVisible();
  await expect(title).toHaveText('Fix toolbar focus修复焦点');
  await title.evaluate(node => { node.textContent = 'Fix   toolbar focus'; });
  await expect(title).toHaveText('Fix toolbar focus修复焦点');

  const removals = await title.evaluate(async node => {
    let count = 0;
    const observer = new MutationObserver(() => {
      // Bound the fixture itself in case the extension never stops writing.
      if (count < 12 && node.childNodes.length > 1) {
        count++;
        node.lastChild!.remove();
      }
    });
    observer.observe(node, { childList: true });
    node.lastChild!.remove();
    await new Promise(resolve => setTimeout(resolve, 1200));
    observer.disconnect();
    return count;
  });
  expect(removals).toBeLessThan(12);
  await expect(title).toHaveText('Fix toolbar focus');
  await expect(popup.getByText('1 / 1')).toBeVisible();
  await expect(popup.getByText('1 failed')).toBeVisible();
  expect(sent).toEqual(['Fix toolbar focus']);
  await popup.getByRole('button', { name: 'Restore original' }).click();
  await expect(title).toHaveText('Fix toolbar focus');
});

test('B18 · a final failed attempt during a redraw remains failed until the reader retries', async ({ extension }) => {
  const html = '<p>Review the changes.</p>';
  const article = await openArticle(extension, '<article>' + html + '</article>');
  const sent: string[] = [];
  const held = Promise.withResolvers<void>();
  let manual = false;
  extension.mockModel(customModel.baseUrl, async request => {
    const { id, text } = singleParagraph((await translationRequest(request)).paragraphs);
    sent.push(text);
    if (manual) return translated([{ id, text: '审查改动。' }]);
    if (sent.length === 3) await held.promise;
    return new Response(null, { status: 503 });
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect.poll(() => sent.length).toBe(3);
  const redraw = () => article.locator('article').evaluate((node, html) => { node.innerHTML = html; }, html);
  await redraw();
  held.resolve();
  const retry = article.getByRole('button', { name: 'Retry' });
  await expect(retry).toBeVisible();
  await redraw();
  await expect(retry).toBeVisible();
  await expect(popup.getByText('1 failed')).toBeVisible();
  await expect(popup.getByText('1 / 1')).toBeVisible();
  expect(sent).toHaveLength(3);
  await popup.close();
  manual = true;
  await retry.click();
  await expect(article.locator('p')).toHaveText('Review the changes.审查改动。');
  expect(sent).toHaveLength(4);
});

test('B18 · moving the last words into a link keeps the translation below the complete original', async ({ extension }) => {
  const article = await openArticle(extension, '<p>Review the changes.</p>');
  const sent: string[] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    const { id, text } = singleParagraph(paragraphs);
    sent.push(text);
    return [{ id, text: '审查改动。' }];
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  const paragraph = article.locator('p');
  await expect(paragraph).toHaveText('Review the changes.审查改动。');
  await paragraph.evaluate(node => {
    node.firstChild!.textContent = 'Review ';
    node.insertAdjacentHTML('beforeend', '<a href="#changes">the changes.</a>');
  });
  await expect(paragraph).toHaveText('Review the changes.审查改动。');
  await expect(popup.getByText('1 / 1')).toBeVisible();
  expect(sent).toEqual(['Review the changes.']);
});

test('B18/B22 · a delayed clone of an expired version cannot display or leave a stale translation', async ({ extension }) => {
  const article = await openArticle(extension, '<main><p>Original text.</p></main>');
  const sent: string[] = [];
  mockTranslations(extension, ({ paragraphs }) => paragraphs.map(({ id, text }) => {
    sent.push(text);
    return { id, text: '译 ' + text };
  }));
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  const main = article.locator('main');
  await expect(main).toHaveText('Original text.译 Original text.');
  const snapshot = await main.innerHTML();
  await main.evaluate(node => node.replaceChildren());
  await expect(panel.getByText('1 skipped')).toBeVisible();
  await main.evaluate((node, snapshot) => {
    node.innerHTML = snapshot;
    node.firstElementChild!.firstChild!.textContent = 'New text.';
  }, snapshot);
  await expect(panel.getByText('1 completed')).toBeVisible();
  expect(await main.textContent()).toBe('New text.译 New text.');
  await panel.getByRole('button', { name: 'Cancel' }).click();
  await main.evaluate((node, snapshot) => node.insertAdjacentHTML('beforeend', snapshot), snapshot);
  await panel.getByRole('button', { name: 'Restore original' }).click();
  await expect(main.locator('p')).toHaveText(['New text.', 'Original text.']);
  expect(sent).toEqual(['Original text.', 'New text.']);
});

test('B18/B22 · restoring reused outputs preserves the site’s original controls, values and listeners', async ({ extension }) => {
  const article = await openArticle(extension, `
    <p>Original.</p><p>Another.</p>
    <input aria-label="First"><input aria-label="Second">`);
  const sent: string[] = [];
  mockTranslations(extension, ({ paragraphs }) => paragraphs.map(({ id, text }) => {
    sent.push(text);
    return { id, text: '译 ' + text };
  }));
  await article.getByLabel('First').fill('Draft');
  await article.getByLabel('Second').fill('Other draft');
  await article.evaluate(() => {
    for (const field of document.querySelectorAll('input')) {
      field.addEventListener('click', () => { field.value = 'Changed'; });
    }
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(panel.getByText('2 completed')).toBeVisible();
  await article.getByText('译 Original.', { exact: true }).evaluate(node => {
    node.replaceChildren(document.querySelector('input')!);
  });
  await panel.getByRole('button', { name: 'Cancel' }).click();
  await expect(panel.getByRole('heading', { name: 'Cancelled' })).toBeVisible();
  await article.getByText('译 Another.', { exact: true }).evaluate(node => {
    node.append(document.querySelector('input[aria-label="Second"]')!);
  });
  await panel.getByRole('button', { name: 'Restore original' }).click();
  await expect(panel.getByRole('button', { name: 'Translate this page' })).toBeEnabled();
  await expect(article.getByLabel('First')).toHaveValue('Draft');
  await expect(article.getByLabel('Second')).toHaveValue('Other draft');
  await article.getByLabel('First').click();
  await expect(article.getByLabel('First')).toHaveValue('Changed');
  await expect(article.locator('p')).toHaveText(['Original.', 'Another.']);
  expect(sent).toEqual(['Original.', 'Another.']);
});

test('B18/B20 · a site overwriting an output cannot silently replace a completed translation', async ({ extension }) => {
  const article = await openArticle(extension, '<p>Source text.</p>');
  const sent: string[] = [];
  mockTranslations(extension, ({ paragraphs }) => paragraphs.map(({ id, text }) => {
    sent.push(text);
    return { id, text: 'Valid result.' };
  }));
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(panel.getByText('1 completed')).toBeVisible();
  const output = article.getByText('Valid result.', { exact: true });
  await output.evaluate(node => { node.textContent = 'Website note.'; });
  await expect(output).toBeVisible();
  await output.evaluate(node => { node.firstChild!.textContent = 'Overwritten.'; });
  await expect(output).toBeVisible();
  await expect(panel.getByText('1 completed')).toBeVisible();
  await panel.getByRole('button', { name: 'Restore original' }).click();
  await expect(article.locator('p')).toHaveText('Source text.Website note.');
  expect(sent).toEqual(['Source text.']);
});
