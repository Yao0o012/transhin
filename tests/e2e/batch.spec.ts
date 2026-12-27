import { expect, test } from './extension';
import { customModel } from './models';
import { mockTranslations, openArticle, translated, translationRequest, type Paragraph } from './reading';

test('D16 · ten short paragraphs fit in one request, eleven split after nine without exposing page positions', async ({ extension }) => {
  const texts = Array.from({ length: 21 }, (_, i) => `Passage ${i + 1}.`);
  const section = (items: string[]) => '<article>' + items.map(text => `<p>${text}</p>`).join('') + '</article>';
  const article = await openArticle(extension,
    '<style>p {margin:0;font:12px/14px sans-serif}</style>' + section(texts.slice(0, 10)) + section(texts.slice(10)));
  await article.setViewportSize({ width: 1000, height: 900 });
  const batches: Paragraph[][] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    batches.push(paragraphs);
    return paragraphs.map(({ id, text }) => ({ id, text: '译' + text })).reverse();
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(panel.getByText('21 completed')).toBeVisible();
  expect(batches.map(items => items.map(item => item.text))).toEqual([
    texts.slice(0, 10), texts.slice(10, 19), texts.slice(19),
  ]);
  expect(batches.map(items => items.map(item => item.group ?? 1))).toEqual([
    [1, 1, 1, 2, 2, 2, 3, 3, 3, 4], [1, 1, 1, 2, 2, 2, 3, 3, 3], [1, 1],
  ]);
  const ids = batches.flat().map(item => item.id);
  expect(new Set(ids).size).toBe(21);
  // The old identifiers included a shared page identifier and a document-wide ordinal.
  expect(ids.every((id, i) => id.includes(`-${i}-`))).toBe(false);
  await expect(article.locator('p')).toHaveText(texts.map(text => text + '译' + text));
});

test('D01/D03 · edit batch units from the keyboard and reopen the saved limits in Chinese', async ({ extension }) => {
  const settings = extension.context.pages()[0]!;
  const url = `chrome-extension://${extension.id}/options.html`;
  await settings.goto(url);
  await settings.getByRole('link', { name: 'Usage and performance' }).click({ timeout: 2500 });
  const count = settings.getByLabel('Paragraphs per batch');
  const length = settings.getByLabel('Unicode code points per batch');
  await expect(count).toHaveValue('10');
  await expect(length).toHaveValue('2000');
  await count.fill('2');
  await count.press('Tab');
  await expect(length).toBeFocused();
  await length.fill('1');
  await length.press('Enter');
  await expect(settings.getByText('Batch settings saved')).toBeVisible();
  await settings.getByRole('link', { name: 'Preferences' }).click();
  await settings.getByRole('combobox', { name: 'Interface language' }).selectOption('zh-CN');
  await settings.getByRole('link', { name: '用量与性能' }).click();
  const paragraphs = settings.getByLabel('每批段数');
  const codePoints = settings.getByLabel('每批 Unicode 码点数');
  await expect(paragraphs).toHaveValue('2');
  await expect(codePoints).toHaveValue('1');
  await paragraphs.fill('1');
  await codePoints.fill('1456');
  await settings.getByRole('button', { name: '保存批量设置' }).press('Enter');
  await expect(settings.getByText('已保存批量设置')).toBeVisible();
  await extension.restart();
  const reopened = extension.context.pages()[0]!;
  await reopened.goto(url + '#usage');
  await expect(reopened.getByLabel('每批段数')).toHaveValue('1');
  await expect(reopened.getByLabel('每批 Unicode 码点数')).toHaveValue('1456');
  await reopened.getByRole('button', { name: '恢复默认批量' }).press('Enter');
  await expect(reopened.getByText('已保存批量设置')).toBeVisible();
  await reopened.reload();
  await expect(reopened.getByLabel('每批段数')).toHaveValue('10');
  await expect(reopened.getByLabel('每批 Unicode 码点数')).toHaveValue('2000');
  await reopened.getByLabel('每批段数').fill('0');
  await reopened.getByRole('button', { name: '保存批量设置' }).click();
  await expect(reopened.getByRole('alert')).toHaveText('请输入 1 到 10 之间的整数，单位为段。');
  await reopened.getByRole('button', { name: '恢复默认批量' }).press('Enter');
  await expect(reopened.getByText('已保存批量设置')).toBeVisible();
  await expect(reopened.getByLabel('每批段数')).toHaveValue('10');
  expect(extension.requests).toEqual([]);
});

test('D03 · invalid limits retain keyboard focus, the editable draft and the previous effective values', async ({ extension }) => {
  const settings = extension.context.pages()[0]!;
  await settings.goto(`chrome-extension://${extension.id}/options.html#usage`);
  const count = settings.getByLabel('Paragraphs per batch');
  const length = settings.getByLabel('Unicode code points per batch');
  await count.fill('2');
  await length.fill('30');
  await length.press('Enter');
  await expect(settings.getByText('Batch settings saved')).toBeVisible();
  for (const [field, over, message] of [
    [count, '11', 'Enter a whole number of paragraphs from 1 to 10.'],
    [length, '2001', 'Enter a whole number of Unicode code points from 1 to 2000.'],
  ] as const) {
    for (const value of ['', '0', '-1', '1.2', over, '9007199254740992']) {
      await field.fill(value);
      await settings.getByRole('button', { name: 'Save batch settings' }).press('Enter');
      await expect(field).toBeFocused();
      await expect(settings.getByRole('alert')).toHaveText(message);
      await expect(field).toHaveValue(value);
      await settings.reload();
      await expect(count).toHaveValue('2');
      await expect(length).toHaveValue('30');
    }
  }
  expect(extension.requests).toEqual([]);
});

test('D16/D17 · a running task applies both limits at its next batch without retranslating prior text', async ({ extension }) => {
  const article = await openArticle(extension, '<p>Sent once.</p>');
  const batches: string[][] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    batches.push(paragraphs.map(item => item.text));
    return paragraphs.map(({ id, text }) => ({ id, text: '译' + text })).reverse();
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(panel.getByText('1 completed')).toBeVisible();
  await panel.close();

  const settings = await extension.context.newPage();
  await settings.goto(`chrome-extension://${extension.id}/options.html#usage`);
  await settings.getByLabel('Paragraphs per batch').fill('2');
  await settings.getByLabel('Unicode code points per batch').fill('10');
  await settings.getByRole('button', { name: 'Save batch settings' }).click();
  await expect(settings.getByText('Batch settings saved')).toBeVisible();
  await settings.close();
  expect(batches).toEqual([['Sent once.']]);

  const texts = ['A.', 'B.', 'Cat.', 'Rabbit.', 'Dog.', 'Mouse.', 'Longer than ten.', 'End.'];
  await article.evaluate(items => document.body.insertAdjacentHTML('beforeend',
    items.map(text => `<p>${text}</p>`).join('')), texts);
  await expect(article.locator('p')).toHaveText(['Sent once.', ...texts].map(text => text + '译' + text));
  expect(batches).toEqual([
    ['Sent once.'], ['A.', 'B.'], ['Cat.'], ['Rabbit.'], ['Dog.', 'Mouse.'], ['Longer than ten.'], ['End.'],
  ]);
});

test('C23/D16 · equivalent groups share a translation even when sent with another group', async ({ extension }) => {
  const copy = '<article><p>Read the guide.</p><p>Open it.</p><p>Close it.</p></article>';
  const article = await openArticle(extension,
    '<style>p{margin:0;font:12px/14px sans-serif}</style><section><p>Read the guide.</p><p>Open it.</p><p>Close it.</p><p>Done.</p></section>' + copy);
  const sent: string[][] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    sent.push(paragraphs.map(item => item.text));
    return paragraphs.map(({ id, text }) => ({ id, text: '译' + sent.length + text }));
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(panel.getByText('7 completed')).toBeVisible();
  await article.evaluate(html => document.body.insertAdjacentHTML('beforeend', html), copy);
  await expect(panel.getByText('10 completed')).toBeVisible();
  expect(sent).toEqual([['Read the guide.', 'Open it.', 'Close it.', 'Done.']]);
  const received = ['Read the guide.译1Read the guide.', 'Open it.译1Open it.', 'Close it.译1Close it.'];
  await expect(article.locator('p')).toHaveText([...received, 'Done.译1Done.', ...received, ...received]);
});

test('D17 · the service may reject a whole overlong paragraph without receiving its protected content', async ({ extension }) => {
  const text = 'x'.repeat(1978);
  // "Run " + "PRIVATE_COMMAND" + " at " + 1978 visible x characters = 2001.
  const source = 'Run PRIVATE_COMMAND at ' + text;
  expect(source).toHaveLength(2001);
  const article = await openArticle(extension, `
    <style>p{margin:0;font:10px/12px sans-serif;overflow-wrap:anywhere}</style>
    <p id="PRIVATE_ID">Run <code>PRIVATE_COMMAND</code> at <a href="/PRIVATE_LINK">${text}</a></p><p>After.</p>`);
  const sent: string[][] = [];
  const bodies: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const { paragraphs } = await translationRequest(request);
    bodies.push(await request.text());
    sent.push(paragraphs.map(item => item.text));
    if (paragraphs[0]!.text.startsWith('Run')) return new Response(null, { status: 400 });
    return translated(paragraphs.map(({ id }) => ({ id, text: '下一段。' })));
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(panel.getByText('1 completed')).toBeVisible();
  await expect(panel.getByText('1 failed')).toBeVisible();
  await expect(article.locator('p')).toHaveText([source + 'Translation failed. Retry', 'After.下一段。']);
  expect(sent).toEqual([['Run [[CODE_0]] at ' + text], ['After.']]);
  expect(bodies.join('')).not.toMatch(/PRIVATE_|reader\.test|private-token/);
});
