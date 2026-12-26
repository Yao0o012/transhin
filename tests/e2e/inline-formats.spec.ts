import { test, expect } from './extension';
import { mockTranslations, openArticle, type Paragraph } from './reading';

type Format = { id: string; kind: string; start: number; end: number };
type Formatted = Paragraph & { formats?: Format[] };

test('C26 · reordered warnings, nested emphasis and commands remain readable and copyable', async ({ extension }) => {
  const article = await openArticle(extension, `<meta charset="utf-8"><p> 🚀  <strong><i>Never</i> run</strong> <del>old tools</del>.
    Use <code>apply  now</code> <samp>--safe</samp> then <kbd>Enter</kbd>.</p>`);
  const original = await article.locator('body').innerHTML();
  const sent: Formatted[][] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    sent.push(paragraphs);
    return paragraphs.map(({ id, formats = [] }: Formatted) => {
      const ranges: Record<string, [number, number]> = {
        strong: [42, 46], i: [42, 44], del: [46, 49], code: [17, 27], samp: [28, 38], kbd: [3, 13],
      };
      return {
        id, text: '先按 [[CODE_2]]，执行 [[CODE_0]] [[CODE_1]]。🚀 切勿运行旧工具。',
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
    id: expect.any(String), text: '🚀 Never run old tools. Use [[CODE_0]] [[CODE_1]] then [[CODE_2]].',
    formats: expect.arrayContaining([
      { id: expect.any(String), kind: 'strong', start: 3, end: 12 },
      { id: expect.any(String), kind: 'i', start: 3, end: 8 },
      { id: expect.any(String), kind: 'del', start: 13, end: 22 },
      { id: expect.any(String), kind: 'code', start: 28, end: 38 },
      { id: expect.any(String), kind: 'samp', start: 39, end: 49 },
      { id: expect.any(String), kind: 'kbd', start: 55, end: 65 },
    ]),
  }]]);
  const result = article.getByText('先按 Enter，执行 apply  now --safe。🚀 切勿运行旧工具。', { exact: true });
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
