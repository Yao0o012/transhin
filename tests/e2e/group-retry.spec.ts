import { expect, test } from './extension';
import { customModel } from './models';
import { completion, openArticle, singleParagraph, translated, translationRequest } from './reading';

test('C20 · duplicate IDs fail only their paragraph and a retry ignores results from the original request', async ({ extension }) => {
  const article = await openArticle(extension, '<p>First page.</p><p>Second page.</p><p>Third page.</p>');
  const groups: string[][] = [];
  const release = Promise.withResolvers<void>();
  let previousId = '';
  extension.mockModel(customModel.baseUrl, async request => {
    const { paragraphs } = await translationRequest(request);
    groups.push(paragraphs.map(item => item.text));
    if (groups.length === 1) {
      expect(paragraphs).toHaveLength(3);
      previousId = paragraphs[1]!.id;
      return completion(JSON.stringify({ translations: [
        { id: paragraphs[2]!.id, text: '第三页。' },
        { id: paragraphs[0]!.id, text: '第一页。' },
        { id: previousId, text: '存疑。' },
        { id: previousId },
        { id: 'unknown', text: '陌生结果。' },
      ] }));
    }
    const { id } = singleParagraph(paragraphs);
    await release.promise;
    return translated([{ id: previousId, text: '旧请求的结果。' }, { id, text: '第二页。' }]);
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  const originals = article.locator('p');
  const first = 'First page.第一页。';
  const third = 'Third page.第三页。';
  await expect(originals).toHaveText([first, 'Second page.Translation failed. Retry', third]);
  await expect(panel.getByText('3 / 3')).toBeVisible();
  await expect(panel.getByText('2 completed')).toBeVisible();
  await expect(panel.getByText('1 failed')).toBeVisible();
  expect(groups).toEqual([['First page.', 'Second page.', 'Third page.']]);
  await panel.close();
  const retry = article.getByRole('button', { name: 'Retry' });
  await retry.evaluate(button => (button as HTMLElement).click());
  await retry.dblclick();
  await expect(originals).toHaveText([first, 'Second page.Retrying…', third]);
  const reopened = await extension.openPopup(article);
  await expect(reopened.getByText('2 / 3')).toBeVisible();
  await expect(reopened.getByText('0 failed')).toBeVisible();
  await expect(reopened.getByText('1 pending')).toBeVisible();
  release.resolve();
  await expect(originals).toHaveText([first, 'Second page.第二页。', third]);
  await expect(reopened.getByText('3 / 3')).toBeVisible();
  await expect(reopened.getByText('3 completed')).toBeVisible();
  expect(groups).toEqual([['First page.', 'Second page.', 'Third page.'], ['Second page.']]);
});

test('C21 · broken JSON, invalid envelopes and truncated groups all allow independent retries', async ({ extension }) => {
  const sources = [
    ['Same words.', 'Same words.'],
    ['Bad response.', 'Also invalid.'],
    ['Truncated group.', 'Still truncated.'],
    ['Bad envelope.', 'Also unsafe.'],
    ['Unfinished group.', 'Also unfinished.'],
    ['Independent paragraph.'],
  ];
  const article = await openArticle(extension, sources.map(group =>
    group.map(text => `<p>${text}</p>`).join('')).join('<hr>'));
  await article.setViewportSize({ width: 1000, height: 1200 });
  const groups: string[][] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const { paragraphs } = await translationRequest(request);
    groups.push(paragraphs.map(item => item.text));
    const translations = paragraphs.map(({ id }) => ({ id, text: '不可采信的残片。' }));
    const message = { content: JSON.stringify({ translations }) };
    if (groups.length === 1) return completion(message.content.slice(0, -1));
    if (groups.length === 2) return completion(JSON.stringify({ translations: translations[0] }));
    if (groups.length === 3) return Response.json({ choices: [{ message, finish_reason: 'length' }] });
    if (groups.length === 4) return Response.json({ choices: { 0: { message } } });
    if (groups.length === 5) return Response.json({ choices: [{ message, finish_reason: null }] });
    const { id, text } = singleParagraph(paragraphs);
    return translated([{ id, text: text === 'Same words.' ? '相同的文字。' : '独立段落。' }]);
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  const originals = article.locator('p');
  const expected = sources.flat().slice(0, -1).map(text => text + 'Translation failed. Retry');
  expected.push('Independent paragraph.独立段落。');
  await expect(panel.getByText('11 / 11')).toBeVisible();
  expect(groups).toEqual(sources);
  await expect(originals).toHaveText(expected);
  await expect(panel.getByText('10 failed')).toBeVisible();
  await panel.close();
  await originals.nth(1).getByRole('button', { name: 'Retry' }).click();
  expected[1] = 'Same words.相同的文字。';
  await expect(originals).toHaveText(expected);
  expect(groups).toEqual([...sources, ['Same words.']]);
  const reopened = await extension.openPopup(article);
  await expect(reopened.getByText('9 failed')).toBeVisible();
  await expect(reopened.getByText('2 completed')).toBeVisible();
  await reopened.getByRole('button', { name: 'Restore original' }).click();
  await expect(originals).toHaveText(sources.flat());
});

test('C21 · a raw or JSON-escaped credential echo invalidates its entire response', async ({ extension }) => {
  const article = await openArticle(extension, '<p>First source.</p><p>Second source.</p><hr><p>Third source.</p><p>Fourth source.</p>');
  const groups: string[][] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const { paragraphs } = await translationRequest(request);
    groups.push(paragraphs.map(item => item.text));
    const content = JSON.stringify({ translations: [
      { id: paragraphs[0]!.id, text: '不可采信。' },
      { id: paragraphs[1]!.id, text: customModel.apiKey },
    ] });
    return completion(groups.length === 1 ? content : content.replace('synthetic', '\\u0073ynthetic'));
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(panel.getByText('4 / 4')).toBeVisible();
  await expect(panel.getByText('4 failed')).toBeVisible();
  await expect(article.getByRole('button', { name: 'Retry' })).toHaveCount(4);
  await expect(article.locator('body')).not.toContainText(customModel.apiKey);
  await expect(article.locator('body')).not.toContainText('不可采信。');
  expect(groups).toEqual([['First source.', 'Second source.'], ['Third source.', 'Fourth source.']]);
});

test('C20 · missing and invalid items stay isolated and a retry button moved by the site cannot send text', async ({ extension }) => {
  const article = await openArticle(extension, `
    <nav></nav>
    <p>First paragraph.</p><p>Missing.</p><p>Empty.</p><hr>
    <p>Second paragraph.</p><p>Wrong type.</p><p>Invisible.</p><hr>
    <p>Third paragraph.</p><p>No text.</p><p>Run <code>test-cli</code> now.</p>`);
  await article.setViewportSize({ width: 1000, height: 1200 });
  const groups: string[][] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const { paragraphs } = await translationRequest(request);
    groups.push(paragraphs.map(item => item.text));
    if (paragraphs.length === 1) return translated([{ id: paragraphs[0]!.id, text: '手动重试。' }]);
    const [valid, middle, last] = paragraphs;
    const good = { id: valid!.id, text: '有效。' };
    if (groups.length === 1) return translated([good, { id: last!.id, text: '   ' }]);
    if (groups.length === 2) return completion(JSON.stringify({ translations: [
      { id: middle!.id, text: ['类型错误。'] }, { id: last!.id, text: '\u3164' }, good,
    ] }));
    const marker = last!.text.slice('Run '.length, -' now.'.length);
    return completion(JSON.stringify({ translations: [{ id: middle!.id }, good, { id: last!.id, text: marker }] }));
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(panel.getByText('9 / 9')).toBeVisible();
  await expect(panel.getByText('6 failed')).toBeVisible();
  const originals = article.locator('p');
  const failure = 'Translation failed. Retry';
  const expected = [
    'First paragraph.有效。', 'Missing.' + failure, 'Empty.' + failure,
    'Second paragraph.有效。', 'Wrong type.' + failure, 'Invisible.' + failure,
    'Third paragraph.有效。', 'No text.' + failure, 'Run test-cli now.' + failure,
  ];
  await expect(originals).toHaveText(expected);
  const initial = [
    ['First paragraph.', 'Missing.', 'Empty.'],
    ['Second paragraph.', 'Wrong type.', 'Invisible.'],
    ['Third paragraph.', 'No text.', expect.stringMatching(/^Run \S+ now\.$/)],
  ];
  expect(groups).toEqual(initial);
  expect(groups.flat().join('')).not.toContain('test-cli');
  await panel.close();
  const moved = originals.nth(1).getByRole('button', { name: 'Retry' });
  await moved.evaluate(button => document.querySelector('nav')!.append(button));
  await article.getByRole('navigation').getByRole('button').click();
  await originals.nth(2).getByRole('button', { name: 'Retry' }).click();
  await expect(originals.nth(2)).toHaveText('Empty.手动重试。');
  expect(groups).toEqual([...initial, ['Empty.']]);
  await expect(originals.nth(1)).toContainText('Translation failed.');
});

test('C12/C20 · a truncated marker fails its paragraph and a source marker fragment survives retry', async ({ extension }) => {
  const article = await openArticle(extension, '<p>Check <code>start --debug</code> now.</p><p>Show [[CODE_9 here.</p>');
  const sent: string[][] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const { paragraphs } = await translationRequest(request);
    sent.push(paragraphs.map(p => p.text));
    if (sent.length === 1) return translated([
      { id: paragraphs[0]!.id, text: '[[CODE_0]] [[CODE_1' },
      { id: paragraphs[1]!.id, text: '显示 ' + paragraphs[1]!.text.split(' ')[1] },
    ]);
    return translated([{ id: singleParagraph(paragraphs).id, text: '检查 [[CODE_0]]' }]);
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(panel.getByText('1 failed')).toBeVisible();
  await expect(panel.getByText('1 completed')).toBeVisible();
  const paragraphs = article.locator('p');
  await expect(paragraphs.first()).not.toContainText('CODE_');
  await expect(paragraphs.last()).toHaveText('Show [[CODE_9 here.显示 [[CODE_9');
  await panel.close();
  await article.getByRole('button', { name: 'Retry' }).click();
  await expect(paragraphs.first()).toHaveText('Check start --debug now.检查 start --debug');
  expect(sent).toEqual([['Check [[CODE_0]] now.', 'Show [[CODE_1]] here.'], ['Check [[CODE_0]] now.']]);
});
