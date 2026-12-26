import { expect, test } from './extension';
import { cacheEntries } from './cache';
import { addTerm } from './glossary';
import { customModel, openSettings } from './models';
import { completion, openArticle, singleParagraph, translated, translationRequest, type Paragraph } from './reading';

const failure = 'Translation failed. Retry';

test('D10/D23/D24 · reordered results keep both copies aligned and only the selected failure retries', async ({ extension }) => {
  const sources = ['Begin.', 'Missing.', 'Proceed.', 'Continue.', 'Repeated.', 'Finish.'];
  const section = '<section>' + sources.map(text => '<p>' + text + '</p>').join('') + '</section>';
  const article = await openArticle(extension, section + section + '<input aria-label="Draft">');
  await article.setViewportSize({ width: 1000, height: 1200 });
  const draft = article.getByLabel('Draft');
  await draft.fill('Unsaved');
  const field = await draft.elementHandle();
  const sent: Paragraph[][] = [];
  const release = Promise.withResolvers<void>();
  const markup = '<img src="/forbidden">结束。';
  extension.mockModel(customModel.baseUrl, async request => {
    const { target, paragraphs } = await translationRequest(request);
    expect(target).toBe('Simplified Chinese');
    expect((await request.json()).messages[0].content).toMatch(/preconditions/i);
    sent.push(paragraphs);
    if (sent.length === 1) return new Response(null, { status: 503 });
    if (sent.length === 2) return translated([
      { id: paragraphs[5]!.id, text: markup },
      { id: paragraphs[4]!.id, text: '歧义一。' },
      { id: paragraphs[3]!.id, text: '继续。' },
      { id: 'unknown', text: '陌生。' },
      { id: paragraphs[2]!.id, text: '前进。' },
      { id: sent[0]![1]!.id, text: '旧结果。' },
      { id: paragraphs[0]!.id, text: '开始。' },
      { id: paragraphs[4]!.id, text: '歧义二。' },
    ]);
    const { id } = singleParagraph(paragraphs);
    await release.promise;
    return translated([{ id: sent[1]![1]!.id, text: '过期。' }, { id, text: '补齐。' }]);
  });
  const panel = await extension.openPopup(article);
  const style = panel.getByRole('combobox', { name: 'Translation style' });
  await style.selectOption({ label: 'Technical documentation' });
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  const expected = ['Begin.开始。', 'Missing.' + failure, 'Proceed.前进。', 'Continue.继续。', 'Repeated.' + failure, 'Finish.' + markup];
  const originals = article.locator('p');
  await expect(originals).toHaveText([...expected, ...expected]);
  await expect(article.locator('img')).toHaveCount(0);
  await expect(panel.getByText('12 / 12')).toBeVisible();
  await expect(panel.getByText('8 completed')).toBeVisible();
  await expect(panel.getByText('4 failed')).toBeVisible();
  expect(sent.map(batch => batch.map(p => p.text))).toEqual([sources, sources]);
  expect(sent.map(batch => batch.map(p => p.group))).toEqual([[1, 1, 1, 2, 2, 2], [1, 1, 1, 2, 2, 2]]);
  await style.selectOption({ label: 'Academic papers' });
  await panel.close();

  const retry = originals.nth(7).getByRole('button');
  await retry.evaluate(button => {
    const input = document.querySelector('input')!;
    input.addEventListener('click', () => { input.value += '!'; });
    button.append(input);
  });
  await draft.click();
  await expect(draft).toHaveValue('Unsaved!');
  await expect(retry).toBeEnabled({ timeout: 1000 });
  await retry.evaluate(button => button.parentElement!.append(document.querySelector('input')!));
  await retry.dblclick();
  await expect(draft).toHaveValue('Unsaved!', { timeout: 1000 });
  const reopened = await extension.openPopup(article);
  const copy = expected.slice();
  copy[1] = 'Missing.Retrying…';
  await expect(originals).toHaveText([...expected, ...copy]);
  await expect(reopened.getByText('11 / 12')).toBeVisible();
  await expect(reopened.getByText('1 pending')).toBeVisible();
  await expect(reopened.getByText('3 failed')).toBeVisible();
  await expect.poll(() => sent.length).toBe(3);
  release.resolve();
  copy[1] = 'Missing.补齐。';
  await expect(originals).toHaveText([...expected, ...copy]);
  await expect(reopened.getByText('9 completed')).toBeVisible();
  await expect(reopened.getByText('12 / 12')).toBeVisible();
  await expect.poll(async () => (await cacheEntries(reopened)).map(row => row.value.text).sort())
    .toEqual(['开始。', '前进。', '继续。', markup, '补齐。'].sort());
  await reopened.getByRole('button', { name: 'Restore original' }).click();
  await expect(originals).toHaveText([...sources, ...sources]);
  await reopened.close();
  expect(await field.evaluate(node => node === document.querySelector('input'))).toBe(true);
  await draft.click();
  await expect(draft).toHaveValue('Unsaved!!');
  expect(sent[2]).toEqual([{ id: expect.any(String), text: 'Missing.' }]);
  expect(new Set(sent.flat().map(p => p.id)).size).toBe(13);
  expect(extension.requests).toEqual(['GET ' + article.url(), ...Array(3).fill('POST ' + customModel.baseUrl + '/chat/completions')]);
});

test('D23 · protected words stay in their own group and reliable plain text can be reattached locally', async ({ extension }) => {
  const article = await openArticle(extension, [
    '<p>Run worker via <code>start  --safe</code>.</p><p>Next.</p><p>Stop worker.</p>',
    '<p>Check <code>status</code>.</p><p>Restart worker.</p><p>Test worker.</p>',
    '<p>Keep worker.</p><p>Inspect [[CODE now.</p><p>Call <code>run</code>.</p>',
  ].join(''));
  await article.setViewportSize({ width: 1000, height: 1200 });
  const settings = await openSettings(extension, article);
  await settings.getByRole('link', { name: 'Glossary' }).click();
  await addTerm(settings, { source: 'worker', translation: '工作进程' });
  await settings.close();
  const sent: Paragraph[][] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const { paragraphs } = await translationRequest(request);
    sent.push(paragraphs);
    const other = paragraphs[3] as Paragraph & { formats: { id: string }[] };
    const responses = [
      { text: '用[[CODE_1]]启动[[CODE_0]]。', formats: [{ id: other.formats[0]!.id, start: 1, end: 11 }] },
      { text: '\u2800\u3164\u200b' },
      { text: '[[CODE_2]]。' },
      { text: '借用命令[[CODE_1]]。' },
      { text: '借用术语[[CODE_0]]。' },
      { text: '测试[[CODE_5]' },
      { text: '[[CODE_6]] [[CODE' },
      { text: '检查[[CODE_7]]。' },
      { text: '调用[[CODE_8' },
    ];
    return completion(JSON.stringify({
      translations: paragraphs.map(({ id }, i) => ({ id, ...responses[i] })).reverse(),
    }));
  });
  const panel = await extension.openPopup(article);
  const originals = article.locator('p');
  const initial = await originals.allTextContents();
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  const plain = '用start  --safe启动工作进程。';
  const expected = initial.map((source, i) => source + (i === 0 ? plain : i === 7 ? '检查[[CODE。' : failure));
  await expect.poll(() => originals.allTextContents()).toEqual(expected);
  await expect(panel.getByText('2 completed')).toBeVisible();
  await expect(panel.getByText('7 failed')).toBeVisible();
  expect(sent.map(batch => batch.map(p => p.group))).toEqual([[1, 1, 1, 2, 2, 2, 3, 3, 3]]);
  expect(sent[0]!.map(p => p.text)).toEqual([
    'Run [[CODE_0]] via [[CODE_1]].', 'Next.', 'Stop [[CODE_2]].',
    'Check [[CODE_3]].', 'Restart [[CODE_4]].', 'Test [[CODE_5]].',
    'Keep [[CODE_6]].', 'Inspect [[CODE_7]] now.', 'Call [[CODE_8]].',
  ]);
  const first = originals.first().getByText(plain, { exact: true });
  await expect(first.locator('*')).toHaveCount(0);
  for (let i = 0; i < 4; i++) await first.evaluate(node => node.remove());
  await expect(panel.getByText('8 failed')).toBeVisible();
  await panel.close();
  await originals.first().getByRole('button', { name: 'Retry' }).click();
  await expect.poll(() => originals.allTextContents()).toEqual(expected);
  const reopened = await extension.openPopup(article);
  await expect(reopened.getByText('2 completed')).toBeVisible();
  await expect(reopened.getByText('7 failed')).toBeVisible();
  expect(sent).toHaveLength(1);
});

test('D11/D23 · malformed, truncated or credential-echoing batches cannot display or cache fragments', async ({ extension }) => {
  const batches = ['Broken', 'Shape', 'Cut', 'Raw', 'Escaped', 'Extra', 'Good']
    .map(name => ['one', 'two', 'three', 'four'].map(number => name + ' ' + number + '.'));
  const article = await openArticle(extension, '<style>p {margin:0;font:12px/14px sans-serif}</style>'
    + batches.map(batch => '<section>' + batch.map(text => '<p>' + text + '</p>').join('') + '</section>').join(''));
  await article.setViewportSize({ width: 1000, height: 1400 });
  const sent: string[][] = [];
  const good = ['甲。', '乙。', '丙。', '丁。'];
  extension.mockModel(customModel.baseUrl, async request => {
    const { paragraphs } = await translationRequest(request);
    sent.push(paragraphs.map(p => p.text));
    expect(paragraphs.map(p => p.group)).toEqual([1, 1, 1, 2]);
    const name = paragraphs[0]!.text.split(' ')[0];
    const translations = paragraphs.map(({ id }, i) => ({ id, text: name === 'Good' ? good[i]! : '不可信。' }));
    const content = JSON.stringify({ translations });
    if (name === 'Broken') return completion(content.slice(0, -1));
    if (name === 'Shape') return completion(JSON.stringify(translations));
    if (name === 'Cut') return Response.json({ choices: [{ message: { content }, finish_reason: 'length' }] });
    const echo = JSON.stringify({ translations: [...translations, { id: 'other', text: customModel.apiKey }] });
    if (name === 'Raw') return completion(echo);
    const escaped = echo.replace('synthetic', '\\u0073ynthetic');
    if (name === 'Escaped') return completion(escaped);
    if (name === 'Extra') return Response.json({ choices: [
      { message: { content } }, { message: { content: escaped } },
    ] });
    return completion(content);
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(panel.getByText('28 / 28')).toBeVisible();
  expect(sent.toSorted()).toEqual(batches.toSorted());
  await expect(article.locator('p')).toHaveText(batches.flatMap((batch, i) =>
    batch.map((source, j) => source + (i === 6 ? good[j] : failure))));
  await expect(panel.getByText('24 failed')).toBeVisible();
  await expect(panel.getByText('4 completed')).toBeVisible();
  await expect.poll(async () => (await cacheEntries(panel)).map(row => row.value.text).sort()).toEqual(good.toSorted());
});
