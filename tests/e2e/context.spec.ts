import { expect, test } from './extension';
import { mockTranslations, openArticle } from './reading';

test('C15 · three consecutive paragraphs share context and reversed results appear under the right originals', async ({ extension }) => {
  const source = ['The worker opens a port.', 'It stays open until shutdown.', 'The client uses it.'];
  const article = await openArticle(extension, '<article>' + source.map(text => `<p>${text}</p>`).join('') + '</article>');
  const groups: string[][] = [];
  const instructions: string[] = [];
  const release = Promise.withResolvers<void>();
  mockTranslations(extension, async ({ paragraphs }, request) => {
    const texts = paragraphs.map(item => item.text);
    groups.push(texts);
    instructions.push((await request.json()).messages[0].content);
    if (texts[0] === 'Next section.') {
      await release.promise;
      return [{ id: paragraphs[0]!.id, text: '下一节。' }];
    }
    if (JSON.stringify(texts) !== JSON.stringify(source)) return [];
    return [
      { id: paragraphs[2]!.id, text: '客户端使用该端口。' },
      { id: paragraphs[1]!.id, text: '该端口保持开放，直至关机。' },
      { id: paragraphs[0]!.id, text: '工作进程打开一个端口。' },
    ];
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(panel.getByText('3 / 3')).toBeVisible();
  expect(groups).toEqual([source]);
  expect(instructions[0]).toMatch(/context/i);
  expect(instructions[0]).toMatch(/each paragraph/i);
  await expect(panel.getByText('3 completed')).toBeVisible();
  const originals = article.locator('article p');
  const bilingual = [
    'The worker opens a port.工作进程打开一个端口。',
    'It stays open until shutdown.该端口保持开放，直至关机。',
    'The client uses it.客户端使用该端口。',
  ];
  await expect(originals).toHaveText(bilingual);
  await article.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<p>Next section.</p>'));
  await expect.poll(() => groups).toEqual([source, ['Next section.']]);
  await expect(panel.getByText('3 / 4')).toBeVisible();
  await expect(originals).toHaveText(bilingual);
  release.resolve();
  await expect(panel.getByText('4 completed')).toBeVisible();
  await expect(article.locator('body > p')).toHaveText('Next section.下一节。');
});

test('C16/D16/D17 · batch adjacent groups of up to three units within 2,000 readable code points, keeping longer units intact', async ({ extension }) => {
  const command = '🚀'.repeat(595);
  const middle = 'b'.repeat(700);
  const other = 'a'.repeat(700);
  const last = 'c'.repeat(700);
  const long = 'd'.repeat(2000) + '🚀';
  const article = await openArticle(extension, `
    <meta charset="utf-8">
    <style>p { margin: 0; font: 10px/12px monospace; overflow-wrap: anywhere }</style>
    <article><p>One.</p><p>Two.</p><p>Three.</p><p>Four.</p></article>
    <article><p>Run   <code>${command}</code>.</p><p>${middle}</p><p>${last}</p></article>
    <article><p>Use   <code>${command}</code>.</p><p>${other}</p><p>${last}e</p></article>
    <article><p>${long}</p><p>End.</p></article>`);
  await article.setViewportSize({ width: 1600, height: 1200 });
  const groups: string[][] = [];
  const numbers: (number | undefined)[][] = [];
  const instructions: string[] = [];
  mockTranslations(extension, async ({ paragraphs }, request) => {
    groups.push(paragraphs.map(item => item.text));
    numbers.push(paragraphs.map(item => item.group));
    instructions.push((await request.json()).messages[0].content);
    return paragraphs.map(({ id, text }) => ({ id, text: '译 ' + text })).reverse();
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(panel.getByText('Waiting for new text')).toBeVisible();
  await expect(panel.getByText('12 / 12')).toBeVisible();
  expect(groups).toEqual([
    ['One.', 'Two.', 'Three.', 'Four.'],
    ['Run [[CODE_0]].', middle, last],
    ['Use [[CODE_0]].', other], [last + 'e'],
    [long], ['End.'],
  ]);
  expect(numbers[0]).toEqual([1, 1, 1, 2]);
  expect(instructions[0]).toMatch(/only within (?:the )?same group/i);
  await expect(article.locator('article:first-of-type p')).toHaveText([
    'One.译 One.', 'Two.译 Two.', 'Three.译 Three.', 'Four.译 Four.',
  ]);
  await expect(panel.getByText('12 completed')).toBeVisible();
  await expect(article.locator('article:last-child p').first()).toHaveText(long + '译 ' + long);
  await expect(article.locator('p').nth(4)).toHaveText(`Run ${command}.译 Run ${command}.`);
});

test('C17/C23 · repeated lines in separate articles keep their own context and position', async ({ extension }) => {
  const article = await openArticle(extension, `
    <article><p>Check the port.</p><p>It is open.</p></article>
    <article><p>Check the shop.</p><p>It is open.</p></article>
    <article><p>It is open.</p><p>It is open.</p></article>`);
  const groups: string[][] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    const texts = paragraphs.map(item => item.text);
    groups.push(texts);
    const result = texts[0] === 'Check the port.' ? ['检查端口。', '端口已开放。']
      : texts[0] === 'Check the shop.' ? ['查看商店。', '商店在营业。']
      : ['已经打开。', '确实打开了。'];
    return paragraphs.map(({ id }, index) => ({ id, text: result[index]! })).reverse();
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(panel.getByText('6 / 6')).toBeVisible();
  expect(groups).toEqual([
    ['Check the port.', 'It is open.'],
    ['Check the shop.', 'It is open.'],
    ['It is open.', 'It is open.'],
  ]);
  await expect(article.locator('p')).toHaveText([
    'Check the port.检查端口。', 'It is open.端口已开放。',
    'Check the shop.查看商店。', 'It is open.商店在营业。',
    'It is open.已经打开。', 'It is open.确实打开了。',
  ]);
});

test('C17 · section, comment and protected boundaries stay separate, with no hidden background', async ({ extension }) => {
  const article = await openArticle(extension, `
    <meta charset="utf-8">
    <style>* { margin: 0; font: 12px/14px sans-serif }</style>
    <article>
      <p>First.</p><h2>Chapter</h2><p>Introduction.</p>
      <p class="comment">First author.</p><p class="comment">Second author.</p>
      <blockquote><p>Quotation.</p></blockquote>
      <ul><li>Item one</li><li>Item two</li></ul>
      <table><tr><td>Cell one</td><td>Cell two</td></tr></table>
      <p>Before code.</p><pre>PRIVATE_BLOCK</pre><p>After code.</p>
      <button hidden>PRIVATE_BUTTON</button><p>After button.</p>
      <div contenteditable>PRIVATE_DRAFT</div><p>After editor.</p>
      <p>这是中文。</p><p>After Chinese.</p>
      <p style="display:none">PRIVATE_HIDDEN</p>
      <p>Before field.<input value="PRIVATE_FIELD"></p>
      <p>Between fields.</p>
      <p><span hidden>PRIVATE_NOTE</span>Last pair.</p> <!-- annotation --> <p>Continue.</p>
    </article>`);
  await article.setViewportSize({ width: 1000, height: 1200 });
  const groups: string[][] = [];
  const bodies: string[] = [];
  mockTranslations(extension, async ({ paragraphs }, request) => {
    groups.push(paragraphs.map(item => item.text));
    bodies.push(await request.text());
    return paragraphs.map(({ id, text }) => ({ id, text: '译 ' + text }));
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(panel.getByText('19 completed')).toBeVisible();
  expect(groups).toEqual([
    ['First.'], ['Chapter'], ['Introduction.'], ['First author.'], ['Second author.'], ['Quotation.'],
    ['Item one'], ['Item two'], ['Cell one'], ['Cell two'], ['Before code.'], ['After code.'],
    ['After button.'], ['After editor.'], ['After Chinese.'],
    ['Before field.'], ['Between fields.'], ['Last pair.', 'Continue.'],
  ]);
  expect(bodies.join('')).not.toMatch(/PRIVATE|这是中文|译 |annotation/);
  await expect(article.locator('h2, li, td')).toHaveText([
    'Chapter译 Chapter', 'Item one译 Item one', 'Item two译 Item two', 'Cell one译 Cell one', 'Cell two译 Cell two',
  ]);
});

test('C17/C31 · overflow clipping excludes hidden runs and blocks without excluding scrollable text', async ({ extension }) => {
  const article = await openArticle(extension, `
    <p>Check <span style="display:inline-block;width:1px;height:1px;overflow:hidden"><span
      style="display:block;margin-top:42px">CLIPPED_LABEL</span></span> now.</p><p>It matters.</p>
    <div style="overflow:hidden;height:20px"><p style="margin-top:80px">CLIPPED_BLOCK</p></div>
    <div style="overflow:auto;height:20px"><p style="margin-top:80px">Scrollable.</p></div>`);
  const groups: string[][] = [];
  const bodies: string[] = [];
  mockTranslations(extension, async ({ paragraphs }, request) => {
    groups.push(paragraphs.map(item => item.text));
    bodies.push(await request.text());
    return paragraphs.map(({ id, text }) => ({ id, text: '译 ' + text }));
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(panel.getByText('Waiting for new text')).toBeVisible();
  expect(groups).toEqual([['Check now.', 'It matters.'], ['Scrollable.']]);
  expect(bodies.join('')).not.toContain('CLIPPED');
  await expect(panel.getByText('3 completed')).toBeVisible();
  await expect(article.locator('p').first()).toHaveText('Check CLIPPED_LABEL now.译 Check now.');
  await expect(article.locator('div p').first()).toHaveText('CLIPPED_BLOCK');
});

test('C17 · zero-size text nested at either paragraph edge breaks context', async ({ extension }) => {
  const article = await openArticle(extension, `
    <p><span>First.<span style="font-size:0">Hidden suffix</span></span></p>
    <p>Second.</p><p><span><span style="font-size:0">Hidden prefix</span>Third.</span></p>`);
  const groups: string[][] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    groups.push(paragraphs.map(item => item.text));
    return paragraphs;
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(panel.getByText('3 completed')).toBeVisible();
  expect(groups).toEqual([['First.'], ['Second.'], ['Third.']]);
});

test('C17/C31 · a partly visible line must not expose its horizontally clipped suffix', async ({ extension }) => {
  const article = await openArticle(extension, `
    <p>Read <span style="display:inline-block;white-space:nowrap;width:30px;overflow:hidden">Public header CLIPPED_LABEL</span> now.</p>
    <p>It matters.</p>`);
  const sent: string[] = [];
  mockTranslations(extension, async ({ paragraphs }, request) => {
    sent.push(await request.text());
    return paragraphs.map(({ id, text }) => ({ id, text: '译' + text }));
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(panel.getByText('2 completed')).toBeVisible();
  const clipped = await article.locator('p > span').first().evaluate(element => {
    const range = document.createRange();
    range.setStart(element.firstChild!, element.textContent!.indexOf('CLIPPED_LABEL'));
    range.setEnd(element.firstChild!, element.textContent!.length);
    return element.getBoundingClientRect().right < range.getBoundingClientRect().left;
  });
  expect(clipped).toBe(true);
  expect(sent.join('')).not.toContain('CLIPPED_LABEL');
  await expect(article.locator('p').first()).toHaveText('Read Public header CLIPPED_LABEL now.译Read now.');
});

test('C17/C31 · a horizontally clipped nested suffix also stops context at the paragraph edge', async ({ extension }) => {
  const article = await openArticle(extension, `
    <p><span>First. <span style="display:inline-block;width:80px;white-space:nowrap;overflow:hidden">Visible beginning of the clipped line. HIDDEN_SUFFIX</span></span></p>
    <p>Second.</p>`);
  const geometry = await article.locator('p span span').evaluate(node => {
    const range = document.createRange();
    range.selectNodeContents(node);
    range.setStart(node.firstChild!, node.textContent!.indexOf('HIDDEN_SUFFIX'));
    return { right: node.getBoundingClientRect().right, markerLeft: range.getBoundingClientRect().left };
  });
  expect(geometry.markerLeft).toBeGreaterThan(geometry.right);
  const groups: string[][] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    groups.push(paragraphs.map(p => p.text));
    return paragraphs;
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(panel.getByText('2 completed')).toBeVisible();
  expect(groups).toEqual([['First.'], ['Second.']]);
});

test('C17/C31 · a nonempty inset or legacy clip cannot expose a hidden part of its text', async ({ extension }) => {
  const article = await openArticle(extension, `
    <p>First <span style="display:inline-block;clip-path:inset(0 90% 0 0)">Header HIDDEN_INSET</span> passage.</p>
    <p>Second <span style="position:absolute;clip:rect(0px,10px,20px,0px)">Header HIDDEN_RECT</span> passage.</p>
    <p>Third <span style="display:inline-block;padding:10px;clip-path:inset(1px)">visible</span> passage.</p>`);
  const concealed = await article.locator('span').evaluateAll(nodes => nodes.slice(0, 2).map(node => {
    const range = document.createRange();
    range.selectNodeContents(node);
    range.setStart(node.firstChild!, node.textContent!.indexOf('HIDDEN'));
    const box = node.getBoundingClientRect();
    return range.getBoundingClientRect().left > box.left + Math.max(10, box.width / 10);
  }));
  expect(concealed).toEqual([true, true]);
  const sent: string[] = [];
  mockTranslations(extension, async ({ paragraphs }, request) => {
    sent.push(await request.text());
    return paragraphs.map(({ id, text }) => ({ id, text: '译' + text }));
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(panel.getByText('3 completed')).toBeVisible();
  expect(sent.join('')).not.toMatch(/HIDDEN_INSET|HIDDEN_RECT/);
  expect(sent.join('')).toContain('Third visible passage.');
  await expect(article.locator('p')).toHaveText([
    'First Header HIDDEN_INSET passage.译First passage.',
    'Second Header HIDDEN_RECT passage.译Second passage.',
    'Third visible passage.译Third visible passage.',
  ]);
});

test('C17/C31 · local and ancestor scaling cannot expand a clipping box in viewport coordinates', async ({ extension }) => {
  const scaled = 'display:inline-block;transform:scale(.25);transform-origin:0 0';
  const crop = 'display:inline-block;white-space:nowrap;width:80px;overflow:hidden';
  const article = await openArticle(extension, `
    <p>Read <span class="crop" style="${crop};${scaled}">Public header HIDDEN_DIRECT</span> now.</p>
    <p>Try <span style="${scaled}"><span class="crop" style="${crop}">Public header HIDDEN_NESTED</span></span> again.</p>
    <p>Check <span style="display:inline-block;zoom:.25"><span class="crop" style="${crop}">Public header HIDDEN_ZOOM</span></span> twice.</p>`);
  const geometry = await article.locator('.crop').evaluateAll(nodes => nodes.map(node => {
    const range = document.createRange();
    range.selectNodeContents(node);
    range.setStart(node.firstChild!, node.textContent!.indexOf('HIDDEN'));
    return node.getBoundingClientRect().right < range.getBoundingClientRect().left;
  }));
  expect(geometry).toEqual([true, true, true]);
  const sent: string[][] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    sent.push(paragraphs.map(p => p.text));
    return paragraphs;
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(panel.getByText('3 completed')).toBeVisible();
  expect(sent.flat()).toEqual(['Read now.', 'Try again.', 'Check twice.']);
});
