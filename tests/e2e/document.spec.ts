import { expect, test } from './extension';
import { mockTranslations, openArticle } from './reading';

test('A05 · every passage keeps its place above nested lists and inside its original table cell', async ({ extension }) => {
  const article = await openArticle(extension, `
    <h2>Small steps</h2><blockquote>Read before starting.</blockquote>
    <ol><li>First step<ul><li>Open a window</li></ul></li><li>Last step</li></ol>
    <table style="margin-top:300vh">
      <tr><th>Resources</th><td><span><a href="/guide">Guide for beginners</a></span></td></tr>
    </table>`);
  const translations = new Map([
    ['Small steps', '小步骤'], ['Read before starting.', '开始前请阅读。'],
    ['First step', '第一步'], ['Open a window', '打开窗口'], ['Last step', '最后一步'],
    ['Resources', '资源'], ['Guide for beginners', '初学者指南'],
  ]);
  const sent: string[] = [];
  mockTranslations(extension, ({ paragraphs }) => paragraphs.map(({ id, text }) => {
    sent.push(text);
    return { id, text: translations.get(text) ?? '意外段落' };
  }));
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(article.getByRole('cell')).toHaveText('Guide for beginners初学者指南');
  expect(sent).toEqual([...translations.keys()]);
  await expect(article.getByRole('link', { name: 'Guide for beginners', exact: true })).toHaveAttribute('href', '/guide');
  await expect(article.getByRole('row')).toHaveCount(1);
  await expect(article.locator('th')).toHaveText('Resources资源');
  await expect(article.locator('ol > li')).toHaveText(['First step第一步Open a window打开窗口', 'Last step最后一步']);
  await expect(article.locator('ul > li')).toHaveText('Open a window打开窗口');
  await expect(article.getByRole('heading')).toHaveText('Small steps小步骤');
  await expect(article.locator('blockquote')).toHaveText('Read before starting.开始前请阅读。');
});

test('A07/A08/A12 · excludes private text, inherits live typography and preserves code and page interactions', async ({ extension }) => {
  const article = await openArticle(extension, `
    <style>
      h2 { font: 800 28px/32px Georgia, serif; color: #425777 }
      p { font: 500 17px/27px Arial, sans-serif; color: #364150 }
      .dark { background: #152030 }
      .dark h2 { color: #bbeeff }
      .dark p { color: #cddfed }
      span { font: 12px serif !important; color: red !important; border: 2px solid; background: plum }
      .sr-only { position: absolute; width: 1px; height: 1px; clip: rect(0,0,0,0) }
    </style>
    <nav><a href="/">Private navigation</a></nav>
    <div style="display: contents">
      <h2>First steps</h2>
      <p>Read <a href="/guide"><em>the guide</em></a>, then run <code>npm  install</code>.
        <button>Private action</button><span contenteditable>Private edit</span>
        <span class="sr-only">Private label</span><span style="opacity:0">Private hint</span>
        <span style="visibility:hidden">Private warning</span><span class="katex">Private formula</span>
      </p>
    </div>
    <form><input aria-label="Name"><p>Private form</p></form>
    <div role="menu"><p>Private choice</p></div><pre><code>Private block</code></pre>
    <details><summary>Private disclosure</summary>Private direct text<p>Private details</p></details>
    <p style="content-visibility:hidden">Private contents</p>
    <p style="height:0;overflow:hidden">Private clipped text</p>
    <p style="clip-path:inset(50%)">Private screen reader text</p>
    <p style="font-size:0">Private zero font</p>
    <div hidden>Private hidden</div><p>2026-02-05</p><p>199.95</p>
    <p>End <span style="content-visibility:hidden">Private inline</span><span
      style="display:contents;visibility:hidden">Private span</span><span role="BUTTON">Private button</span>of page.</p>
    <script>
      document.querySelector('p a').addEventListener('click', event => {
        event.preventDefault();
        document.title += 'Clicked';
      });
    </script>`);
  const link = article.getByRole('link', { name: 'the guide' });
  const name = article.getByLabel('Name');
  await name.fill('Private name');
  await link.click();
  await expect(article).toHaveTitle('Clicked');
  const sent: string[] = [];
  mockTranslations(extension, ({ paragraphs }) => paragraphs.map(({ id, text }) => {
    sent.push(text);
    if (text === 'First steps') return { id, text: '第一步' };
    if (text === 'End of page.') return { id, text: '结束。' };
    return { id, text: '阅读指南，再运行 [[CODE_0]]。' };
  }));
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(article.getByText('结束。')).toBeVisible();
  expect(sent).toEqual(['First steps', 'Read the guide, then run [[CODE_0]].', 'End of page.']);
  const translated = article.getByText('阅读指南，再运行 npm  install。', { exact: true });
  expect(await translated.innerText()).toBe('阅读指南，再运行 npm  install。');
  for (const dark of [false, true]) {
    await article.evaluate(dark => document.body.classList.toggle('dark', dark), dark);
    for (const [source, result] of [
      [article.locator('h2'), article.getByText('第一步', { exact: true })],
      [article.locator('p').first(), translated],
    ] as const) {
      for (const property of ['font-family', 'font-size', 'font-weight', 'line-height', 'color']) {
        const original = await source.evaluate((node, key) => getComputedStyle(node).getPropertyValue(key), property);
        await expect(result).toHaveCSS(property, original);
      }
      await expect(result).toHaveCSS('opacity', '0.85');
      await expect(result).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await expect(result).toHaveCSS('border-left-width', '0px');
    }
  }
  await popup.close();
  await expect(link).toHaveAttribute('href', '/guide');
  await link.click();
  await expect(article).toHaveTitle('ClickedClicked');
  await name.fill('New private name');
  const reopened = await extension.openPopup(article);
  await reopened.getByRole('button', { name: 'Restore original' }).click();
  await expect(translated).toHaveCount(0);
  await expect(article.getByText('第一步')).toHaveCount(0);
  await expect(article.locator('p code')).toHaveText('npm  install');
  await expect(name).toHaveValue('New private name');
  await link.click();
  await expect(article).toHaveTitle('ClickedClickedClicked');
});

test('A05/A08 · flex and grid headings place the translation below the original link', async ({ extension }) => {
  const article = await openArticle(extension, `
    <style>h2 { font: 700 26px/32px Georgia; color: #425777 } .dark h2 { color: #eee }</style>
    <h2 style="display:flex"><a href="/guide">Getting started</a></h2>
    <h2 style="display:grid;grid-template-columns:1fr 1fr"><a href="/api">API reference</a></h2>`);
  mockTranslations(extension, ({ paragraphs }) => paragraphs.map(({ id, text }) =>
    ({ id, text: 'Result ' + text })));
  const original = await article.locator('body').innerHTML();
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(popup.getByText('Waiting for new text', { exact: true })).toBeVisible();
  for (const [index, title] of ['Getting started', 'API reference'].entries()) {
    const heading = article.getByRole('heading').nth(index);
    const link = article.getByRole('link', { name: title, exact: true });
    const result = article.getByText('Result ' + title, { exact: true });
    const rect = (await link.boundingBox())!;
    expect((await result.boundingBox())!.y).toBeGreaterThanOrEqual(rect.y + rect.height);
    await article.evaluate(() => document.body.classList.toggle('dark'));
    for (const property of ['font-family', 'font-size', 'line-height', 'font-weight', 'color']) {
      const value = await heading.evaluate((node, key) => getComputedStyle(node).getPropertyValue(key), property);
      await expect(result).toHaveCSS(property, value);
    }
  }
  await popup.getByRole('button', { name: 'Restore original' }).click();
  await expect.poll(() => article.locator('body').innerHTML()).toBe(original);
});
