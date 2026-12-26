import { expect, test } from './extension';
import { serial, mockTranslations, openArticle, singleParagraph } from './reading';

test('B15/B19 · new discussion text respects language and privacy filters, including inline controls', async ({ extension }) => {
  const article = await openArticle(extension, '<main></main>');
  const sent: string[] = [];
  const bodies: string[] = [];
  mockTranslations(extension, async ({ paragraphs }, request) => {
    bodies.push(await request.text());
    return paragraphs.map(({ id, text }) => {
      sent.push(text);
      return { id, text: text === 'Setup' ? '安装' : '请阅读这份说明。' };
    });
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  const idle = popup.getByText('Waiting for new text');
  await expect(idle).toBeVisible();
  await article.getByRole('main').evaluate(main => main.insertAdjacentHTML('beforeend', `
    <h2>Setup</h2>
    <p>中文文档</p><p>我们用 React 和 TypeScript 编写组件。</p>
    <p>December 31, 2026</p><p>199.95</p>
    <p>請閱讀這份說明。<button>PRIVATE button</button><input value="PRIVATE input">
      <progress max="5" value="3">PRIVATE progress</progress><meter value="0.5">PRIVATE meter</meter>
      <span role="progressbar">PRIVATE loading</span><span role="meter">PRIVATE rating</span>
      <span role="scrollbar">PRIVATE scroll</span><span aria-hidden="TRUE">PRIVATE hint</span>
    </p>
    <div role="radiogroup">PRIVATE options<label><input type="radio">PRIVATE option</label></div>
    <div contenteditable><p>PRIVATE draft</p></div><textarea>PRIVATE edit</textarea>
    <math><mi>PRIVATE equation</mi></math><span class="katex">PRIVATE formula</span>
    <div style="display:none">PRIVATE hidden</div><pre><code>PRIVATE block</code></pre>
  `));
  await expect(article.getByText('安装', { exact: true })).toBeVisible();
  await expect(idle).toBeVisible();
  expect(sent).toEqual(['Setup', '請閱讀這份說明。']);
  expect(bodies.join('')).not.toContain('PRIVATE');
  await expect(article.getByText('请阅读这份说明。', { exact: true })).toBeVisible();
});

test('B13/B14/B19 · new comments, lists and table cells join the current screen before the backlog', async ({ extension }) => {
  const article = await serial.openArticle(extension, `
    <style>
      body { height: 700vh; overflow-anchor: none; font: 18px/24px Arial }
      body, h2, p, ol, ul { margin: 0 }
      h2 { font: 700 26px/32px Georgia }
      body > p, main, table { position: absolute }
    </style>
    <p>Started here.</p>
    <p style="top:175vh">Just above.</p>
    <main style="top:202vh"></main>
    <p style="top:350vh">Half a screen ahead.</p>
    <p style="top:450vh">One and a half ahead.</p>
    <p style="top:550vh">Further down.</p>`);
  await article.setViewportSize({ width: 900, height: 600 });
  const release = Promise.withResolvers<void>();
  const sent: string[][] = [];
  serial.mockTranslations(extension, async ({ paragraphs }) => {
    sent.push(paragraphs.map(p => p.text));
    if (sent.length === 1) await release.promise;
    return paragraphs.map(({ id, text }) => ({ id, text: '译 ' + text }));
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect.poll(() => sent).toEqual([['Started here.']]);
  await article.getByRole('main').evaluate(main => {
    window.scrollTo(0, innerHeight * 2);
    main.insertAdjacentHTML('beforeend', `
      <h2>First steps</h2><p>Read <a href="/guide"><em>the guide</em></a>, then run <code>npm  install</code>.</p>
      <ol><li>First step<ul><li>Open a window</li></ul></li></ol>
      <p style="margin-top:400px">Moved below.</p>
      <table style="top:300px"><tr><th>Resources</th><td>Examples</td></tr></table>`);
  });
  const original = await article.locator('body').innerHTML();
  const moving = article.getByText('Moved below.', { exact: true });
  await expect(moving).toBeInViewport();
  await expect(popup.getByText('0 / 12')).toBeVisible();
  expect(sent).toEqual([['Started here.']]);
  release.resolve();
  await expect(popup.getByText('12 completed')).toBeVisible();
  expect(sent).toEqual([
    ['Started here.'], ['First steps'], ['Read the guide, then run [[CODE_0]].'],
    ['First step'], ['Open a window'], ['Resources'], ['Examples'], ['Moved below.'],
    ['Half a screen ahead.', 'One and a half ahead.'], ['Just above.'], ['Further down.'],
  ]);
  await expect(article.locator('main > p').last()).not.toBeInViewport();
  await expect(article.getByRole('heading')).toHaveText('First steps译 First steps');
  await expect(article.locator('main > p').first()).toHaveText(
    'Read the guide, then run npm  install.译 Read the guide, then run npm  install.');
  await expect(article.locator('ol > li')).toHaveText('First step译 First stepOpen a window译 Open a window');
  await expect(article.locator('ul > li')).toHaveText('Open a window译 Open a window');
  await expect(article.locator('th')).toHaveText('Resources译 Resources');
  await expect(article.getByRole('cell')).toHaveText('Examples译 Examples');
  await expect(article.locator('body > p')).toHaveText([
    'Started here.译 Started here.', 'Just above.译 Just above.', 'Half a screen ahead.译 Half a screen ahead.',
    'One and a half ahead.译 One and a half ahead.', 'Further down.译 Further down.',
  ]);
  await popup.getByRole('button', { name: 'Restore original' }).click();
  await expect.poll(() => article.locator('body').innerHTML()).toBe(original);
});

test('B19 · new technical comments keep both commands local and follow the page theme through restore', async ({ extension }) => {
  const article = await openArticle(extension, `
    <style>
      h2 { font: 800 28px/32px Georgia, serif; color: #425777 }
      p { font: 500 17px/27px Arial, sans-serif; color: #364150 }
      .dark { background: #152030 }
      .dark h2 { color: #bbeeff }
      .dark p { color: #cddfed }
      span { font: 12px serif !important; color: red !important }
    </style>
    <main></main>`);
  const sent: string[] = [];
  mockTranslations(extension, ({ paragraphs }) => paragraphs.map(({ id, text }) => {
    sent.push(text);
    return { id, text: text === 'First steps' ? '第一步' : '请在 [[CODE_1]] 前运行 [[CODE_0]]。' };
  }));
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(popup.getByText('Waiting for new text')).toBeVisible();
  await popup.close();
  await article.getByRole('main').evaluate(main => {
    main.insertAdjacentHTML('beforeend', `
      <h2>First steps</h2>
      <p>Run <a href="/guide"><code>npm  install</code></a> before <span role="code generic">npm <b>test</b></span>.</p>
      <input aria-label="Name">`);
    main.querySelector('a')!.addEventListener('click', event => {
      event.preventDefault();
      document.title += 'Clicked';
    });
  });
  const name = article.getByLabel('Name');
  await name.fill('PRIVATE name');
  const link = article.getByRole('link');
  await link.click();
  await expect(article).toHaveTitle('Clicked');
  await expect.poll(() => sent.length).toBe(2);
  expect(sent).toEqual(['First steps', 'Run [[CODE_0]] before [[CODE_1]].']);
  const command = article.getByText('请在 npm test 前运行 npm  install。', { exact: true });
  await expect(command).toBeVisible();
  expect(await command.innerText()).toBe('请在 npm test 前运行 npm  install。');
  const rect = (await link.boundingBox())!;
  expect((await command.boundingBox())!.y).toBeGreaterThanOrEqual(rect.y + rect.height);
  for (const dark of [false, true]) {
    await article.evaluate(dark => document.body.classList.toggle('dark', dark), dark);
    for (const [source, result] of [
      [article.getByRole('heading'), article.getByText('第一步', { exact: true })],
      [article.locator('p'), command],
    ] as const) {
      for (const property of ['font-family', 'font-size', 'font-weight', 'line-height', 'color']) {
        const value = await source.evaluate((node, key) => getComputedStyle(node).getPropertyValue(key), property);
        await expect(result).toHaveCSS(property, value);
      }
      await expect(result).toHaveCSS('opacity', '0.85');
    }
  }
  await expect(link).toHaveAttribute('href', '/guide');
  await link.click();
  await expect(article).toHaveTitle('ClickedClicked');
  const reopened = await extension.openPopup(article);
  await reopened.getByRole('button', { name: 'Restore original' }).click();
  await expect(command).toHaveCount(0);
  await expect(name).toHaveValue('PRIVATE name');
  await expect(link).toHaveText('npm  install');
  await link.click();
  await expect(article).toHaveTitle('ClickedClickedClicked');
});

test('B19 · invalid replies stay with their new comment and only the selected command retries', async ({ extension }) => {
  const article = await openArticle(extension, '<main></main>');
  const sent: string[] = [];
  const release = Promise.withResolvers<void>();
  mockTranslations(extension, async ({ paragraphs }) => {
    const { id, text } = singleParagraph(paragraphs);
    const retry = sent.includes(text);
    sent.push(text);
    if (text === 'Wrong ID.') return [{ id: 'other', text: '错位。' }];
    if (text === 'Missing.') return [];
    if (text === 'Duplicate.') return [{ id, text: '重复。' }, { id, text: '冲突。' }];
    if (text === 'Run [[CODE_0]].') {
      return [{ id, text: retry ? '运行 [[CODE_0]]。' : '无效 [[CODE_0]] [[CODE_0]]。' }];
    }
    if (text === 'Last.') await release.promise;
    return [{ id, text: text === 'Last.' ? '最后。' : '<em>继续。</em>' }];
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(popup.getByText('Waiting for new text')).toBeVisible();
  await popup.close();
  await article.getByRole('main').evaluate(main => main.insertAdjacentHTML('beforeend', `
    <article><p>Wrong ID.</p></article><article><p>Missing.</p></article>
    <article><p>Duplicate.</p></article><article><p>Run <code>build --test</code>.</p></article>
    <article><p>Continue.</p></article><article><p>Last.</p></article>`));
  const comments = article.locator('p');
  await expect(comments.nth(4)).toHaveText('Continue.<em>继续。</em>');
  await expect(comments.nth(5)).toHaveText('Last.');
  for (const comment of (await comments.all()).slice(0, 4)) {
    await expect(comment.getByRole('button', { name: 'Retry' })).toBeVisible();
  }
  await expect(article.getByRole('main')).not.toContainText(/错位|重复|冲突|无效/);
  release.resolve();
  await expect(comments.nth(5)).toHaveText('Last.最后。');
  await comments.nth(3).getByRole('button', { name: 'Retry' }).click();
  await expect(comments.nth(3)).toHaveText('Run build --test.运行 build --test。');
  await expect(article.getByRole('button', { name: 'Retry' })).toHaveCount(3);
  expect(sent).toEqual(['Wrong ID.', 'Missing.', 'Duplicate.', 'Run [[CODE_0]].', 'Continue.', 'Last.', 'Run [[CODE_0]].']);
});
