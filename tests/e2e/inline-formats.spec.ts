import { test, expect } from './extension';
import { mockTranslations, openArticle, type Paragraph } from './reading';

type Format = { id: string; kind: string; start: number; end: number };
type Formatted = Paragraph & { formats?: Format[] };

test('C26 · reordered warnings, nested emphasis and commands remain readable and copyable', async ({ extension }) => {
  const article = await openArticle(extension, `<meta charset="utf-8"><p> 🚀  <strong><i>Never</i> run</strong> <del>old tools</del>.
    Use <code>apply  now</code> <samp>--safe</samp> then <kbd>Enter</kbd> (e\u0301).</p>`);
  const original = await article.locator('body').innerHTML();
  const sent: Formatted[][] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    sent.push(paragraphs);
    return paragraphs.map(({ id, formats = [] }: Formatted) => {
      const ranges: Record<string, [number, number]> = {
        strong: [42, 46], i: [42, 44], del: [46, 49], code: [17, 27], samp: [28, 38], kbd: [3, 13],
      };
      return {
        id, text: '先按 [[CODE_2]]，执行 [[CODE_0]] [[CODE_1]]。🚀 切勿运行旧工具。e\u0301',
        formats: formats.map(({ id, kind }) => {
          const [start, end] = ranges[kind]!;
          return { id, start, end };
        }).reverse(),
      };
    });
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(popup.getByText('1 completed')).toBeVisible();
  expect(sent).toEqual([[{
    id: expect.any(String), text: '🚀 Never run old tools. Use [[CODE_0]] [[CODE_1]] then [[CODE_2]] (e\u0301).',
    formats: expect.arrayContaining([
      { id: expect.any(String), kind: 'strong', start: 3, end: 12 },
      { id: expect.any(String), kind: 'i', start: 3, end: 8 },
      { id: expect.any(String), kind: 'del', start: 13, end: 22 },
      { id: expect.any(String), kind: 'code', start: 28, end: 38 },
      { id: expect.any(String), kind: 'samp', start: 39, end: 49 },
      { id: expect.any(String), kind: 'kbd', start: 55, end: 65 },
    ]),
  }]]);
  const result = article.getByText('先按 Enter，执行 apply  now --safe。🚀 切勿运行旧工具。e\u0301', { exact: true });
  await expect(result.locator('strong')).toHaveText('切勿运行');
  await expect(result.locator('strong i')).toHaveText('切勿');
  await expect(result.locator('del')).toHaveText('旧工具');
  await expect(result.locator('kbd')).toHaveText('Enter');
  await expect(result.locator('samp')).toHaveText('--safe');
  await popup.close();
  await extension.context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://reader.test' });
  await result.locator('code').evaluate(node => {
    const selection = getSelection()!;
    selection.selectAllChildren(node);
    document.execCommand('copy');
    selection.removeAllRanges();
  });
  expect(await article.evaluate(() => navigator.clipboard.readText())).toBe('apply  now');
  await article.locator('p').evaluate(p => p.setAttribute('lang', 'en'));
  await article.waitForTimeout(1200);
  expect(sent).toHaveLength(1);
  const reopened = await extension.openPopup(article);
  await reopened.getByRole('button', { name: 'Restore original' }).click();
  await expect.poll(() => article.locator('body').innerHTML()).toBe(original.replace('<p>', '<p lang="en">'));
});

test('C28 · borrowed formats and markup stay plain while a missing command requires one manual retry', async ({ extension }) => {
  const article = await openArticle(extension, `<p><b>Important</b> warning.</p>
    <p><em>Stop</em> now.</p><p>Run <code>local-only</code>.</p>`);
  const original = await article.locator('body').innerHTML();
  const malicious = '警告<img src="https://wrong.test/image" onerror="document.title=1">'
    + '<script>document.title=2</script><style>@import "https://wrong.test/style";</style>[链接](https://wrong.test)';
  const sent: Formatted[][] = [];
  mockTranslations(extension, ({ paragraphs }: { paragraphs: Formatted[] }) => {
    sent.push(paragraphs);
    return paragraphs.map(({ id, text, formats }, index) => {
      if (text.startsWith('Run ')) {
        if (sent.length === 1) return { id, text: '执行损坏的指令。', formats };
        return { id, text: text.replace('Run ', '执行 ') };
      }
      return {
        id, text: index ? '请停止。' : malicious,
        formats: [{ id: paragraphs[1 - index]?.formats?.[0]?.id, start: 0, end: 2 }],
      };
    }).reverse();
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(popup.getByText('2 completed')).toBeVisible();
  await expect(popup.getByText('1 failed')).toBeVisible();
  for (const text of [malicious, '请停止。']) {
    const result = article.getByText(text, { exact: true });
    await expect(result).toBeVisible();
    await expect(result.locator('*')).toHaveCount(0);
  }
  await expect(article.locator('img, a, script, style')).toHaveCount(0);
  await expect(article).toHaveTitle('');
  await expect(article.getByText('执行损坏的指令。')).toHaveCount(0);
  await expect(article.locator('p code')).toHaveText('local-only');
  expect(sent.map(group => group.length)).toEqual([3]);
  expect(extension.requests.some(url => url.includes('wrong.test'))).toBe(false);
  await popup.close();
  await article.getByRole('button', { name: 'Retry' }).click();
  await expect(article.getByText('执行 local-only.', { exact: true })).toBeVisible();
  const reopened = await extension.openPopup(article);
  await expect(reopened.getByText('3 completed')).toBeVisible();
  expect(sent.map(group => group.length)).toEqual([3, 1]);
  expect(sent[1]![0]!.text).toMatch(/^Run /);
  await reopened.getByRole('button', { name: 'Restore original' }).click();
  await expect.poll(() => article.locator('body').innerHTML()).toBe(original);
});

test('C26 · passages with the same words retain their own semantics after an inline edit', async ({ extension }) => {
  const article = await openArticle(extension, '<p><b>Keep</b> this.</p><hr><p><s>Keep</s> this.</p>');
  const sent: string[] = [];
  mockTranslations(extension, ({ paragraphs }: { paragraphs: Formatted[] }) =>
    paragraphs.map(({ id, formats = [] }) => {
      sent.push(...formats.map(format => format.kind));
      return { id, text: '保留此项。', formats: formats.map(({ id }) => ({ id, start: 0, end: 2 })) };
    }));
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(popup.getByText('2 completed')).toBeVisible();
  expect(sent).toEqual(['b', 's']);
  const first = article.locator('p').first();
  const last = article.locator('p').last();
  await expect(first.locator('b')).toHaveText(['Keep', '保留']);
  await expect(last.locator('s')).toHaveText(['Keep', '保留']);
  await first.locator('b').first().evaluate(node => node.outerHTML = '<em>Keep</em>');
  await expect(first.locator('em')).toHaveText(['Keep', '保留']);
  await expect(last.locator('s')).toHaveText(['Keep', '保留']);
  await expect(first.locator('b')).toHaveCount(0);
  expect(sent).toEqual(['b', 's', 'em']);
});
