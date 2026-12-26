import { expect, test, type Extension } from './extension';
import { serial, mockTranslations, openArticle, translated, translationRequest, singleParagraph } from './reading';

// These navigation checks count a new model call on every invocation,
// including an unchanged passage on a different route of the same origin.
async function disableCache(extension: Extension) {
  const settings = await extension.context.newPage();
  await settings.goto(`chrome-extension://${extension.id}/options.html#usage`);
  const enabled = settings.getByRole('checkbox', { name: 'Local translation cache' });
  await enabled.uncheck();
  await expect(enabled).toBeEnabled();
  await expect(enabled).not.toBeChecked();
  await settings.close();
}

test('B22/B23 · anchors keep the active task, changing paths clears results and stops queued work', async ({ extension }) => {
  await disableCache(extension);
  const article = await serial.openArticle(extension, `
    <nav><a href="#later" onclick="this.textContent='Visited'">Contents</a></nav>
    <input aria-label="Notes">
    <p style="display:flex" id="notes/summary">Introduction.</p><hr><p id="later">In flight.</p><hr><p id="last">Queued.</p>
  `);
  await article.getByRole('textbox').fill('Personal notes');
  const sent: string[] = [];
  const release = Promise.withResolvers<void>();
  let pending: AbortSignal | undefined;
  serial.mockTranslations(extension, async ({ paragraphs }, request) => {
    const { id, text } = singleParagraph(paragraphs);
    sent.push(text);
    if (text === 'In flight.' && !pending) {
      pending = request.signal;
      await release.promise;
    }
    return [{ id, text: '译文 ' + text }];
  });

  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect.poll(() => sent).toEqual(['Introduction.', 'In flight.']);
  await popup.close();
  await article.getByRole('link', { name: 'Contents' }).click();
  await expect(article).toHaveURL(/#later$/);
  await article.evaluate(() => {
    location.hash = 'notes/summary';
    const last = document.querySelector('#last')!;
    last.replaceWith(last.cloneNode(true));
  });
  const same = await extension.openPopup(article);
  await expect(same.getByText('1 completed')).toBeVisible();
  await expect(same.getByRole('button', { name: 'Pause' })).toBeVisible();
  await same.close();
  await expect(article.getByText('译文 Introduction.')).toBeVisible();
  await expect(article.locator('p').first()).toHaveCSS('flex-wrap', 'wrap');
  expect(pending?.aborted).toBe(false);

  await article.evaluate(() => {
    history.pushState({}, '', '/next?private-token#notes/summary');
    document.querySelector('#last')!.textContent = 'New article.';
  });
  await expect.poll(() => pending?.aborted).toBe(true);
  release.resolve();
  await expect(article.getByText(/译文/)).toHaveCount(0);
  await expect(article.locator('p').first()).toHaveCSS('flex-wrap', 'nowrap');
  await expect(article.getByRole('textbox')).toHaveValue('Personal notes');
  await article.getByRole('link', { name: 'Visited' }).click();
  const next = await extension.openPopup(article);
  const translate = next.getByRole('button', { name: 'Translate this page' });
  await expect(translate).toBeEnabled();
  expect(sent).toEqual(['Introduction.', 'In flight.']);
  await translate.click();
  await expect(article.getByText('译文 New article.')).toBeVisible();
  expect(sent).toEqual(['Introduction.', 'In flight.', 'Introduction.', 'In flight.', 'New article.']);
});

test('B23 · query changes and hash routes end the task, including history traversal', async ({ extension }) => {
  await disableCache(extension);
  const article = await openArticle(extension, '<p>Shared heading.</p>');
  const sent: string[] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    const { id, text } = singleParagraph(paragraphs);
    sent.push(text);
    return [{ id, text: '标题' }];
  });

  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await popup.close();
  const result = article.getByText('标题');
  await expect(result).toBeVisible();
  const previous = article.url();
  await article.evaluate(() => history.replaceState({}, '', '?article=two'));
  await expect(result).toHaveCount(0);
  const second = article.url();
  expect(second).not.toEqual(previous);
  const steps = [
    () => article.evaluate(() => { location.hash = '/articles/three'; }),
    () => article.evaluate(() => history.pushState({}, '', '#!/articles/four')),
    () => article.evaluate(() => history.pushState({}, '', '#articles/five')),
    () => article.evaluate(() => history.pushState({}, '', '#articles/six')),
    () => article.goBack(),
    () => article.goBack(),
    () => article.goBack(),
    () => article.goBack(),
    () => article.goForward(),
  ];
  for (const [i, navigate] of steps.entries()) {
    const panel = await extension.openPopup(article);
    await panel.getByRole('button', { name: 'Translate this page' }).click();
    await expect(result).toBeVisible();
    await panel.close();
    await navigate();
    await expect(result).toHaveCount(0);
    expect(sent).toHaveLength(i + 2);
  }
  await expect(article).toHaveURL(second + '#/articles/three');
});

test('B23 · a service grant cannot forward a previous article’s start command', async ({ extension }) => {
  const article = await openArticle(extension, '<p>Original article.</p>');
  const sent: string[] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    const { id, text } = singleParagraph(paragraphs);
    sent.push(text);
    return [{ id, text: '译文 ' + text }];
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await article.evaluate(() => {
    history.pushState({}, '', '/new');
    document.querySelector('p')!.textContent = 'Unrequested article.';
  });
  await extension.answerPermission(true);
  await expect(popup.getByRole('alert')).toBeVisible();
  await popup.close();

  const next = await extension.openPopup(article);
  const translate = next.getByRole('button', { name: 'Translate this page' });
  await expect(translate).toBeEnabled();
  expect(sent).toEqual([]);
  await translate.click();
  await expect(article.getByText('译文 Unrequested article.')).toBeVisible();
  expect(sent).toEqual(['Unrequested article.']);
});

test('B22/B23 · navigation during backoff ends retries and resets an open panel', async ({ extension }) => {
  const article = await serial.openArticle(extension, '<p>Failed.</p><hr><p>Throttled.</p><hr><p>Still queued.</p>');
  const sent: string[] = [];
  extension.mockModel(serial.model.baseUrl, async request => {
    const { paragraphs } = await translationRequest(request);
    const { id, text } = singleParagraph(paragraphs);
    sent.push(text);
    if (text === 'Failed.') return translated([]);
    if (text === 'Throttled.') return new Response(null, { status: 429, headers: { 'Retry-After': '2' } });
    return translated([{ id, text: '译文 ' + text }]);
  });

  const popup = await extension.openPopup(article);
  const translate = popup.getByRole('button', { name: 'Translate this page' });
  await translate.click();
  await extension.answerPermission(true);
  await expect(popup.getByText('Waiting to retry')).toBeVisible();
  const retry = article.getByRole('button', { name: 'Retry' });
  await expect(retry).toBeVisible();
  await article.evaluate(() => history.pushState({}, '', '?next'));
  await expect(retry).toHaveCount(0);
  await expect(translate).toBeEnabled();
  // Leave the original nodes intact past the service deadline.
  await new Promise(resolve => setTimeout(resolve, 2100));
  expect(sent).toEqual(['Failed.', 'Throttled.']);

  await article.evaluate(() => { document.body.innerHTML = '<p>After navigation.</p>'; });
  await translate.click();
  await expect(article.getByText('译文 After navigation.')).toBeVisible();
  expect(sent).toEqual(['Failed.', 'Throttled.', 'After navigation.']);
});

test('B22 · reload, cross-document navigation and tab closure release outstanding work', async ({ extension }) => {
  const article = await openArticle(extension, '<p>Same text in every document.</p>');
  const pending: AbortSignal[] = [];
  const release = Promise.withResolvers<void>();
  mockTranslations(extension, async ({ paragraphs }, request) => {
    pending.push(request.signal);
    await release.promise;
    return paragraphs.map(({ id }) => ({ id, text: '迟到的译文' }));
  });
  // Keep the browser running when the reader closes its tab.
  await extension.context.newPage();
  const steps = [
    () => article.reload(),
    () => article.goto('https://reader.test/another-document'),
    () => article.close(),
  ];
  for (const [index, leave] of steps.entries()) {
    const popup = await extension.openPopup(article);
    const translate = popup.getByRole('button', { name: 'Translate this page' });
    await expect(translate).toBeEnabled();
    expect(pending).toHaveLength(index);
    await translate.click();
    if (!index) await extension.answerPermission(true);
    await expect.poll(() => pending.length).toBe(index + 1);
    await popup.close();
    await leave();
    await expect.poll(() => pending[index]?.aborted).toBe(true);
  }
  release.resolve();
  expect(pending).toHaveLength(3);
});

test('B23 · hashbang and query routes without slashes stop the active article', async ({ extension }) => {
  await disableCache(extension);
  const article = await openArticle(extension, '<p>First article.</p>');
  const sent: string[] = [];
  mockTranslations(extension, ({ paragraphs }) => paragraphs.map(({ id, text }) => {
    sent.push(text);
    return { id, text: 'Translated' };
  }));
  await article.evaluate(() => history.replaceState(null, '', '#!article?id=1'));
  const panel = await extension.openPopup(article);
  const start = panel.getByRole('button', { name: 'Translate this page' });
  for (const fragment of ['#!article?id=2', '#article?id=3', '#article?id=4']) {
    await article.locator('p').evaluate(node => { node.textContent = 'First article.'; });
    await start.click();
    if (!sent.length) await extension.answerPermission(true);
    await expect(article.getByText('Translated')).toBeVisible();
    await article.evaluate(fragment => {
      history.pushState(null, '', fragment);
      document.querySelector('p')!.textContent = 'Private article.';
    }, fragment);
    await expect(start).toBeEnabled();
  }
  expect(sent).toEqual(['First article.', 'First article.', 'First article.']);
});
