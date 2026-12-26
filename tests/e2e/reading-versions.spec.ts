import { expect, test } from './extension';
import { customModel } from './models';
import { serial, mockTranslations, openArticle, translationRequest, singleParagraph } from './reading';

test('B20 · progress counts a skipped version immediately and keeps the total through a manual retry', async ({ extension }) => {
  const article = await serial.openArticle(extension, '<p>First.</p><hr><p>Second.</p>');
  const sent: string[] = [];
  const old = Promise.withResolvers<void>();
  const revised = Promise.withResolvers<void>();
  const retried = Promise.withResolvers<void>();
  serial.mockTranslations(extension, async ({ paragraphs }) => {
    const { id, text } = singleParagraph(paragraphs);
    const retry = sent.includes(text);
    sent.push(text);
    if (text === 'Second.') await old.promise;
    if (text === 'Revised.') await revised.promise;
    if (text === 'Third.') {
      if (!retry) return [];
      await retried.promise;
    }
    return [{ id, text: '译 ' + text }];
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect.poll(() => sent).toEqual(['First.', 'Second.']);
  await expect(popup.getByText('1 / 2')).toBeVisible();

  await article.getByText('Second.', { exact: true }).evaluate(node => {
    node.firstChild!.textContent = 'Draft.';
  });
  await expect(popup.getByText('2 / 2')).toBeVisible();
  await expect(popup.getByText('1 skipped')).toBeVisible();
  await expect(popup.getByText(/new versions count separately/i)).toBeVisible();
  await article.evaluate(() => {
    document.querySelectorAll('p')[1]!.textContent = 'Revised.';
    document.body.insertAdjacentHTML('beforeend', '<hr><p>Third.</p>');
  });
  old.resolve();
  await expect.poll(() => sent).toEqual(['First.', 'Second.', 'Revised.']);
  await expect(article.getByText('译 Second.')).toHaveCount(0);
  await expect(popup.getByText('2 / 4')).toBeVisible();
  await expect(popup.getByText('2 pending')).toBeVisible();
  revised.resolve();
  await expect(popup.getByText('Waiting for new text')).toBeVisible();
  await expect(popup.getByText('2 completed')).toBeVisible();
  await expect(popup.getByText('1 failed')).toBeVisible();
  await expect(popup.getByText('1 skipped')).toBeVisible();
  await popup.close();
  await article.getByRole('button', { name: 'Retry' }).click();
  const reopened = await extension.openPopup(article);
  await expect(reopened.getByText('3 / 4')).toBeVisible();
  await expect(reopened.getByText('1 pending')).toBeVisible();
  await expect(reopened.getByText('0 failed')).toBeVisible();
  retried.resolve();
  await expect(reopened.getByText('4 / 4')).toBeVisible();
  await expect(reopened.getByText('3 completed')).toBeVisible();
  await expect(reopened.getByText('1 skipped')).toBeVisible();
  await expect(reopened.getByText('Waiting for new text')).toBeVisible();
  await expect(article.locator('p')).toHaveText(['First.译 First.', 'Revised.译 Revised.', 'Third.译 Third.']);
  expect(sent).toEqual(['First.', 'Second.', 'Revised.', 'Third.', 'Third.']);
});

test('B17 · edits, replacement, hiding, collapse and ancestor removal retire outputs, failures and queued work', async ({ extension }) => {
  const stages = ['Done', 'Failed', 'Queued'];
  const group = (name: string) => `<section id="${name}">
    <p>${name} edit.</p>
    <p>${name} replace.</p>
    <div><p>${name} hide.</p></div>
    <details open><summary>Details</summary><p>${name} collapse.</p></details>
    <aside><p>${name} remove.</p></aside>
  </section>`;
  const article = await serial.openArticle(extension, group('Done') + group('Failed') + '<p>Held.</p>' + group('Queued'));
  await article.setViewportSize({ width: 1024, height: 1600 });
  const held = Promise.withResolvers<void>();
  const sent: string[] = [];
  serial.mockTranslations(extension, async ({ paragraphs }) => {
    sent.push(...paragraphs.map(item => item.text));
    if (paragraphs.some(item => item.text === 'Held.')) await held.promise;
    return paragraphs.filter(item => !item.text.startsWith('Failed')).map(({ id, text }) => ({ id, text: '译 ' + text }));
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect.poll(() => sent.at(-1)).toBe('Held.');
  await expect(popup.getByText('10 / 16')).toBeVisible();
  await expect(article.getByRole('button', { name: 'Retry' })).toHaveCount(5);
  await article.evaluate(() => {
    for (const section of document.querySelectorAll('section')) {
      section.querySelector('p')!.firstChild!.textContent = 'Edited ' + section.id;
      section.querySelector('p:nth-child(2)')!.outerHTML = '<p>Replaced ' + section.id + '</p>';
      section.querySelector('div')!.hidden = true;
      section.querySelector('details')!.open = false;
      section.querySelector('aside')!.remove();
    }
  });
  await expect(popup.getByText('15 skipped')).toBeVisible();
  await expect(popup.getByText('0 completed')).toBeVisible();
  await expect(popup.getByText('0 failed')).toBeVisible();
  await expect(article.locator('body')).not.toContainText(/译 |Translation failed/);
  held.resolve();
  await expect(popup.getByText('Waiting for new text')).toBeVisible();
  await expect(popup.getByText('22 / 22')).toBeVisible();
  await expect(popup.getByText('7 completed')).toBeVisible();
  expect(sent.slice(11)).toEqual(stages.flatMap(name => ['Edited ' + name, 'Replaced ' + name]));
});

test('B17/B20 · returning versions recover their own results or failures without growing the total', async ({ extension }) => {
  const article = await openArticle(extension, `
    <details open><summary>Examples</summary>
      <p>Run <code>one</code>.</p>
      <p>Another example.</p>
    </details>`);
  const sent: string[] = [];
  mockTranslations(extension, ({ paragraphs }) => paragraphs.flatMap(({ id, text }) => {
    sent.push(text);
    return text === 'Another example.' ? [] : [{ id, text: '译 ' + text }];
  }));
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(popup.getByText('2 / 2')).toBeVisible();
  await article.locator('details').evaluate(details => { details.removeAttribute('open'); });
  await expect(popup.getByText('2 skipped')).toBeVisible();
  await article.evaluate(() => {
    document.body.insertAdjacentHTML('afterbegin', '<p>Already above.</p>');
    document.querySelector('details')!.open = true;
  });
  await expect(popup.getByText('Waiting for new text')).toBeVisible();
  await expect(popup.getByText('3 / 3')).toBeVisible();
  await expect(popup.getByText('2 completed')).toBeVisible();
  await expect(popup.getByText('1 failed')).toBeVisible();
  await expect(article.getByRole('button', { name: 'Retry' })).toHaveCount(1);
  await expect(article.getByText('译 Run one.', { exact: true })).toBeVisible();

  await article.locator('code').evaluate(code => { code.textContent = 'two'; });
  await expect(popup.getByText('1 skipped')).toBeVisible();
  await expect(article.getByText('译 Run one.')).toHaveCount(0);
  await expect(article.getByText('译 Run two.', { exact: true })).toBeVisible();
  await expect(popup.getByText('4 / 4')).toBeVisible();
  await article.locator('details p').first().evaluate(node => { node.innerHTML = 'Run  <code>one</code>.'; });
  await expect(article.getByText('译 Run one.', { exact: true })).toBeVisible();
  await expect(popup.getByText('4 / 4')).toBeVisible();
  await expect(popup.getByText('1 skipped')).toBeVisible();
  expect(sent).toEqual(['Run [[CODE_0]].', 'Another example.', 'Already above.', 'Run [[CODE_0]].']);
});

test('B17 · hiding work in backoff cancels the old retry and does not reset the attempt limit', async ({ extension }) => {
  const article = await openArticle(extension, '<section><p>Try this paragraph.</p></section>');
  const sent: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    sent.push(singleParagraph((await translationRequest(request)).paragraphs).text);
    return new Response(null, { status: 503 });
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(popup.getByText('Waiting to retry')).toBeVisible();
  await article.locator('section').evaluate(node => node.setAttribute('hidden', ''));
  await expect(popup.getByText('1 skipped')).toBeVisible();
  await expect(popup.getByText('Waiting for new text')).toBeVisible();
  await new Promise(resolve => setTimeout(resolve, 1100));
  expect(sent).toEqual(['Try this paragraph.']);
  await article.locator('section').evaluate(node => node.removeAttribute('hidden'));
  await expect(popup.getByText('Waiting for text to settle')).toBeVisible();
  await expect(article.getByRole('button', { name: 'Retry' })).toBeVisible();
  expect(sent).toEqual(Array(3).fill('Try this paragraph.'));
  await expect(popup.getByText('1 / 1')).toBeVisible();
  await expect(popup.getByText('1 failed')).toBeVisible();
});

test('B17/B20 · a CSS checkbox switch retires hidden prose and waits for revealed prose to settle', async ({ extension }) => {
  const article = await openArticle(extension, `
    <style>input:checked ~ #one, input:not(:checked) ~ #two { display: none }</style>
    <input type="checkbox"><p id="one">Visible first.</p><p id="two">Revealed later.</p>`);
  const sent: string[] = [];
  mockTranslations(extension, ({ paragraphs }) => paragraphs.map(({ id, text }) => {
    sent.push(text);
    return { id, text: '译 ' + text };
  }));
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(panel.getByText('1 completed')).toBeVisible();
  await panel.close();
  await article.getByRole('checkbox').check();
  await expect(article.locator('#one')).toHaveText('Visible first.');
  expect(sent).toEqual(['Visible first.']);
  await expect(article.locator('#two')).toHaveText('Revealed later.译 Revealed later.');
  const reopened = await extension.openPopup(article);
  await expect(reopened.getByText('1 completed')).toBeVisible();
  await expect(reopened.getByText('1 skipped')).toBeVisible();
  expect(sent).toEqual(['Visible first.', 'Revealed later.']);
});

test('B17 · expanding zero-height and zero-width sections via CSS transitions reveals stable text', async ({ extension }) => {
  const article = await openArticle(extension, `
    <style>section { overflow:hidden; transition:height .3s, width .3s }</style>
    <button onclick="document.querySelector('#row').style.height='80px'">Open row</button>
    <section id="row" style="height:0"><p>Vertical text.</p></section>
    <button onclick="document.querySelector('#column').style.width='200px'">Open column</button>
    <section id="column" style="width:0"><p>Horizontal text.</p></section>`);
  const sent: string[] = [];
  mockTranslations(extension, ({ paragraphs }) => paragraphs.map(({ id, text }) => {
    sent.push(text);
    return { id, text: '译 ' + text };
  }));
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(panel.getByText('Waiting for new text')).toBeVisible();
  await panel.close();
  expect(sent).toEqual([]);
  await article.getByRole('button', { name: 'Open row' }).click();
  await expect(article.locator('#row')).toHaveCSS('height', '80px');
  await expect(article.getByText('译 Vertical text.', { exact: true })).toBeVisible();
  expect(sent).toEqual(['Vertical text.']);
  await article.getByRole('button', { name: 'Open column' }).click();
  await expect(article.locator('#column')).toHaveCSS('width', '200px');
  await expect(article.getByText('译 Horizontal text.', { exact: true })).toBeVisible();
  expect(sent).toEqual(['Vertical text.', 'Horizontal text.']);
});
