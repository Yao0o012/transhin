import { expect, test } from './extension';
import { customModel } from './models';
import { completion, mockTranslations, openArticle, translated, type Paragraph } from './reading';
import { readingRequest, selectionButton } from './selection';

type Formatted = Paragraph & { formats?: { id: string; start: number; end: number }[] };

test('C29 · narrow technical pages retain typography, hierarchy and keyboard controls in both themes', async ({ extension }) => {
  const command = 'build--' + 'narrow'.repeat(10);
  const article = await openArticle(extension, `<style>
      body { font: 500 16px/24px Arial; color: #152030; background: white }
      h2 { display: flex; font: 700 22px/30px Georgia; color: #385791 }
      p { display: grid; grid-template-columns: 1fr 1fr }
      .dark { background: #152030; color: #deedff }
      .dark h2 { color: #badaff }
      code { overflow-wrap: anywhere }
      span :is(a,code,em) { white-space: nowrap !important; font: 11px/14px serif !important; color: red !important }
    </style>
    <h2 id="topic"><a id="jump" href="#more">Project guide</a></h2>
    <p>Run <code>${command}</code></p>
    <ol start="7"><li>Read <em>this</em><ol><li>Open here</li></ol></li><li>Next step</li></ol>
    <table><tr><th scope="col">Command</th><td>Get help</td></tr></table>
    <input aria-label="Notes"><div id="more"></div>`);
  await article.setViewportSize({ width: 320, height: 800 });
  await article.locator('#jump').evaluate(link => link.addEventListener('click', event => {
    event.preventDefault();
    document.title += 'clicked';
  }));
  const input = article.getByRole('textbox');
  await input.fill('Private draft');
  const original = await article.locator('body').innerHTML();
  const sent: string[][] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    sent.push(paragraphs.map(p => p.text));
    return paragraphs.map(({ id, text, formats }: Formatted) => ({
      id, text: '译文·' + text,
      formats: formats?.map(({ id, start, end }) => ({ id, start: start + 3, end: end + 3 })),
    }));
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(popup.getByText('7 completed')).toBeVisible();
  await popup.close();
  expect(sent).toEqual(['Project guide', 'Run [[CODE_0]]', 'Read this', 'Open here', 'Next step', 'Command', 'Get help']
    .map(text => [text]));
  await expect(article.getByRole('heading', { level: 2 })).toHaveCount(1);
  await expect(article.locator('#topic,#jump,#more')).toHaveCount(3);
  await expect(article.locator('ol[start="7"] > li')).toHaveCount(2);
  await expect(article.getByRole('listitem')).toHaveCount(3);
  await expect(article.locator('li')).toHaveText([
    'Read this译文·Read thisOpen here译文·Open here', 'Open here译文·Open here', 'Next step译文·Next step',
  ]);
  await expect(article.getByRole('row')).toHaveCount(1);
  await expect(article.getByRole('columnheader')).toHaveText('Command译文·Command');
  await expect(article.getByRole('cell')).toHaveText('Get help译文·Get help');
  const heading = article.getByRole('heading');
  const title = heading.getByText(/^译文·/);
  const grid = article.locator('p');
  const line = grid.getByText(/^译文·/);
  const parent = article.locator('li').first();
  const step = parent.getByText('译文·Read this', { exact: true });
  for (const dark of [false, true]) {
    await article.evaluate(dark => document.body.classList.toggle('dark', dark), dark);
    for (const [source, output, inline] of [[heading, title, 'a'], [grid, line, 'code'], [parent, step, 'em']] as const) {
      await expect(output).toHaveCSS('opacity', '0.85');
      for (const property of ['font-family', 'font-size', 'line-height', 'font-weight', 'color']) {
        const value = await source.evaluate((node, name) => getComputedStyle(node).getPropertyValue(name), property);
        await expect(output).toHaveCSS(property, value);
        if (property !== 'font-family' || inline !== 'code') await expect(output.locator(inline)).toHaveCSS(property, value);
      }
    }
    await expect(step.locator('em')).toHaveCSS('font-style', 'italic');
    await expect(line.locator('code')).toHaveText(command);
    for (const [before, after] of [[article.locator('#jump'), title], [grid.locator('code').first(), line],
      [step, parent.getByRole('list')]] as const) {
      const originalBox = (await before.boundingBox())!;
      expect((await after.boundingBox())!.y).toBeGreaterThanOrEqual(originalBox.y + originalBox.height);
    }
    expect(await article.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  }
  await article.locator('#jump').press('Enter');
  await expect(article).toHaveTitle('clicked');
  await input.press('End');
  await input.press('!');
  await expect(input).toHaveValue('Private draft!');
  const reopened = await extension.openPopup(article);
  await expect(reopened.getByText('7 / 7')).toBeVisible();
  await reopened.getByRole('button', { name: 'Restore original' }).click();
  await expect.poll(() => article.locator('body').innerHTML()).toBe(original);
  await expect(heading).toHaveCSS('flex-wrap', 'nowrap');
  await reopened.close();
  await expect(input).toHaveValue('Private draft!');
  await article.locator('#jump').press('Enter');
  await expect(article).toHaveTitle('clickedclicked');
  expect(sent).toHaveLength(7);
});

test('C28/C29 · hidden translated markup falls back locally and generated text stays out of later requests', async ({ extension }) => {
  const article = await openArticle(extension, `<style>#docs span a { display: none !important }</style>
    <p id="docs">Open <a href="#details">guide</a>.</p>
    <p>Visit <a href="#details"><em>port</em></a>.</p><div id="details"></div>`);
  const pages: string[][] = [];
  const selections: unknown[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const input = await readingRequest(request);
    if ('mode' in input) {
      selections.push(input);
      return completion(JSON.stringify({ id: input.id, mode: input.mode, text: '港口' }));
    }
    pages.push(input.paragraphs.map(p => p.text));
    return translated(input.paragraphs.map(({ id, text, formats }: Formatted) => {
      if (text.startsWith('Open')) return {
        id, text: '请看指南。', formats: formats?.map(({ id }) => ({ id, start: 2, end: 4 })),
      };
      if (text.startsWith('Visit')) return {
        id, text: '访问港口。', formats: formats?.map(({ id }) => ({ id, start: 2, end: 4 })),
      };
      return { id, text: '新增正文。' };
    }));
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(popup.getByText('2 completed')).toBeVisible();
  await popup.close();
  const fallback = article.getByText('请看指南。', { exact: true });
  await expect(fallback).toBeVisible();
  expect(await fallback.innerText()).toBe('请看指南。');
  await expect(fallback.locator('*')).toHaveCount(0);
  const link = article.getByRole('link', { name: '港口' });
  await link.locator('em').selectText();
  await article.waitForTimeout(300);
  await expect(selectionButton(article)).toHaveCount(0);
  await article.getByRole('link', { name: 'port', exact: true }).locator('em').selectText();
  await selectionButton(article).click();
  await expect(article.getByRole('dialog')).toContainText('港口');
  expect(selections).toEqual([{
    id: expect.any(String), mode: 'word', target: 'Simplified Chinese', text: 'port', sentence: 'Visit port.', offset: 6,
  }]);
  await article.keyboard.press('Escape');
  await article.locator('body').evaluate(body => body.insertAdjacentHTML('beforeend', '<p>New paragraph.</p>'));
  await expect(article.getByText('新增正文。', { exact: true })).toBeVisible();
  const reopened = await extension.openPopup(article);
  await expect(reopened.getByText('3 completed')).toBeVisible();
  expect(pages).toEqual([['Open guide.', 'Visit port.'], ['New paragraph.']]);
  await reopened.getByRole('button', { name: 'Restore original' }).click();
  await expect(article.locator('p')).toHaveText(['Open guide.', 'Visit port.', 'New paragraph.']);
});
