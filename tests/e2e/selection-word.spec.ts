// B03–B05/B07/B25: real selected ranges, payloads at the model HTTP boundary and displayed
// meanings. Linguistic quality and native menu delivery are outside this test.
import { expect, test } from './extension';
import { customModel, openSettings } from './models';
import { completion, singleParagraph } from './reading';
import { selectionRequest, selectionArticle, selectionButton } from './selection';

test('B03/B25 · a word sends only its sentence and shows this meaning before other senses', async ({ extension }) => {
  const article = await selectionArticle(extension, `
    <p>PRIVATE_BEFORE. The <a href="/PRIVATE">client</a> opens a <em>port</em>. PRIVATE_AFTER.</p>
    <p>PRIVATE_NEIGHBOR.</p>`);
  const bodies: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const body = await request.text();
    bodies.push(body);
    const { id, mode } = JSON.parse(JSON.parse(body).messages[1].content);
    return completion(JSON.stringify({ id, mode, text: '端口', alternatives: ['港口', '左舷'] }));
  });

  await article.locator('em').selectText();
  await selectionButton(article).click();
  await expect.poll(() => bodies.length).toBe(1);
  expect(bodies[0]).not.toMatch(/PRIVATE|reader\.test|private-token|synthetic-reading-key/);
  expect(JSON.parse(JSON.parse(bodies[0]!).messages[1].content)).toEqual({
    id: expect.any(String), mode: 'word', text: 'port', target: 'Simplified Chinese',
    sentence: 'The client opens a port.', offset: 19,
  });
  await expect(article.getByRole('dialog')).toContainText(/In this sentence.*端口.*Other common meanings.*港口.*左舷/s);
});

test('B03/B04/B05 · a safe word beside private content gets only a general meaning even in the target language', async ({ extension }) => {
  const article = await selectionArticle(extension, `
    <meta charset="UTF-8"><p>Open <code>PRIVATE_CODE</code> at this <em>port</em>.</p>
    <p>这是一个<span hidden>PRIVATE_HIDDEN</span><em>城市</em>。</p>
    <p>Call <input type="password" value="PRIVATE_PASSWORD"> to check the <em>number</em>.</p>
    <p>Missing punctuation <em>here</em></p>`);
  const sent: unknown[] = [];
  const bodies: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const body = await request.text();
    bodies.push(body);
    const input = JSON.parse(JSON.parse(body).messages[1].content);
    sent.push(input);
    return completion(JSON.stringify({ id: input.id, mode: input.mode, text: '一般释义', alternatives: ['不可靠的其他义项'] }));
  });
  for (const text of ['port', '城市', 'number', 'here']) {
    await article.getByText(text, { exact: true }).selectText();
    await selectionButton(article).click();
    const dialog = article.getByRole('dialog');
    await expect(dialog).toContainText(/No sentence context.*General meaning.*一般释义/s);
    await expect(dialog).not.toContainText('不可靠的其他义项');
    await dialog.getByRole('button', { name: 'Close' }).click();
  }
  expect(sent).toEqual(['port', '城市', 'number', 'here'].map(text => ({
    id: expect.any(String), mode: 'word', text, target: 'Simplified Chinese',
  })));
  expect(bodies.join('')).not.toMatch(/PRIVATE|Missing punctuation|Open|check the|这是一个/);
});

test('B03/B07 · editing a sibling in the sentence cancels an in-flight meaning for the second occurrence', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>The port <b>forwards to</b> the port.</p>');
  const sent: unknown[] = [];
  const gate = Promise.withResolvers<void>();
  let aborted = false;
  extension.mockModel(customModel.baseUrl, async request => {
    const input = await selectionRequest(request);
    sent.push(input);
    request.signal.addEventListener('abort', () => { aborted = true; });
    await gate.promise;
    return completion(JSON.stringify({ id: input.id, mode: input.mode, text: '过期释义' }));
  });

  await article.locator('p').evaluate(node => {
    const end = node.lastChild!;
    getSelection()!.setBaseAndExtent(end, 5, end, 9);
  });
  await selectionButton(article).click();
  await expect.poll(() => sent).toEqual([{
    id: expect.any(String), mode: 'word', text: 'port', target: 'Simplified Chinese',
    sentence: 'The port forwards to the port.', offset: 25,
  }]);
  await article.locator('b').evaluate(node => { node.textContent = 'is near'; });
  try {
    await expect(article.getByRole('dialog')).toHaveCount(0);
    await expect.poll(() => aborted).toBe(true);
  } finally {
    gate.resolve();
  }
  await expect(article.getByText('过期释义')).toHaveCount(0);
});

test('B03/B12 · a word requires a matching, nonempty primary meaning and can omit other meanings', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>The client opens a <em>port</em>.</p>');
  const invalid = [
    { id: 'old-lookup' }, { mode: 'translation' }, { text: '  ' }, { text: '\u200b' },
    { alternatives: [customModel.apiKey] },
  ];
  let index = 0;
  extension.mockModel(customModel.baseUrl, async request => {
    const { id, mode } = await selectionRequest(request);
    const value = { id, mode, text: '端口', ...invalid[index++] };
    return completion(JSON.stringify(value).replace('synthetic', '\\u0073ynthetic'));
  });
  const dialog = article.getByRole('dialog');
  for (let i = 0; i <= invalid.length; i++) {
    await article.locator('em').selectText();
    await selectionButton(article).click();
    if (i < invalid.length) {
      await expect(dialog.getByRole('alert'), JSON.stringify(invalid[i])).toBeVisible();
      await expect(dialog).not.toContainText(/端口|synthetic-reading-key/);
      await dialog.getByRole('button', { name: 'Close' }).click();
      await article.mouse.click(2, 2);
    } else {
      await expect(dialog).toContainText(/In this sentence.*端口/s);
      await expect(dialog).not.toContainText('Other common meanings');
    }
  }
});

test('B03/B05/B17 · cropped ancestors block word context and cross-range selection, and stay out of page requests', async ({ extension }) => {
  const article = await selectionArticle(extension, `
    <p>The <span style="display:inline-block;clip-path:circle(0)"><i>PRIVATE_MASK</i></span> client opens a <em>port</em>.</p>
    <hr><p>The <span style="display:inline-block;clip-path:polygon(0 0, 0 0, 0 0)"><i>PRIVATE_POLYGON</i></span> client uses a <em>router</em>.</p>
    <hr><p>The <span style="display:inline-block;width:1px;height:1px;overflow:hidden"><i
      style="display:block;margin-top:42px">PRIVATE_CROPPED</i></span> client needs a <em>port</em>.</p>
    <hr><p>The <span style="display:inline-block;transform:scale(0)"><i>PRIVATE_ZERO</i></span> client needs a <em>server</em>.</p>`);
  // Both cropped examples containing "port" must exercise the network boundary.
  const settings = await openSettings(extension, article);
  await settings.getByRole('link', { name: 'Usage and performance' }).click();
  const cache = settings.getByRole('checkbox', { name: 'Local translation cache' });
  await cache.uncheck();
  await expect(cache).toBeEnabled();
  await expect(cache).not.toBeChecked();
  await settings.close();
  await article.bringToFront();
  const bodies: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const body = await request.text();
    bodies.push(body);
    const { id, mode, paragraphs } = JSON.parse(JSON.parse(body).messages[1].content);
    return completion(JSON.stringify(mode ? { id, mode, text: 'General definition' }
      : { translations: [{ id: singleParagraph(paragraphs).id, text: 'Translated' }] }));
  });
  for (const paragraph of await article.locator('p').all()) {
    await paragraph.locator('em').selectText();
    await selectionButton(article).click();
    await expect(article.getByRole('dialog')).toContainText('No sentence context');
    await article.keyboard.press('Escape');
    // Deliver the changed selection before pressing the browser accelerator.
    await paragraph.evaluate(node => new Promise<void>(resolve => {
      document.addEventListener('selectionchange', () => resolve(), { once: true });
      getSelection()!.selectAllChildren(node);
    }));
    await extension.shortcut('U');
    await expect(article.getByRole('alert')).toContainText('Select readable text');
    await article.keyboard.press('Escape');
  }
  await extension.shortcut('Y');
  await expect(article.getByText('Translated', { exact: true })).toHaveCount(4);
  expect(bodies).toHaveLength(8);
  expect(bodies.slice(0, 4).map(body => JSON.parse(JSON.parse(body).messages[1].content))).toEqual(
    ['port', 'router', 'port', 'server'].map(text => ({
      id: expect.any(String), mode: 'word', target: 'Simplified Chinese', text,
    })),
  );
  expect(bodies.join('')).not.toMatch(/PRIVATE/);
});
