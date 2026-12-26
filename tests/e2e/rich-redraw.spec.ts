import { expect, test, type Extension } from './extension';
import { mockTranslations, openArticle, type Paragraph } from './reading';
import { selectionButton } from './selection';

type Formatted = Paragraph & { formats?: { id: string; kind: string; start: number; end: number }[] };

const comment = (target: string) => `<p>View the <strong><a href="/${target}"><em>patch</em></a></strong>.</p>`;
const source = 'View the patch.';
const result = '查看补丁。';

async function discussion(extension: Extension, html: string, hold?: Promise<void>) {
  const article = await openArticle(extension, html);
  const sent: string[][] = [];
  mockTranslations(extension, async ({ paragraphs }, request) => {
    sent.push(paragraphs.map(p => p.text));
    expect(await request.text()).not.toMatch(/reader\.test|\/private-/);
    await hold;
    return paragraphs.map(({ id, text, formats }: Formatted) => ({
      id, text: text === source ? result : '新评论。',
      formats: formats?.map(({ id }) => ({ id, start: 2, end: 4 })),
    }));
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  return { article, panel, sent };
}

test('C23/C27/C30 · rebuilding a discussion with nested results keeps one copy per current source and link', async ({ extension }) => {
  const held = Promise.withResolvers<void>();
  const { article, panel, sent } = await discussion(extension,
    `<article id="first">${comment('private-one')}</article><article id="second">${comment('private-two')}</article>`,
    held.promise);
  await expect.poll(() => sent).toEqual([[source]]);
  await expect(panel.getByText('2 pending')).toBeVisible();
  await article.locator('#first').evaluate((node, html) => { node.innerHTML = html; }, comment('private-now'));
  held.resolve();
  await expect(panel.getByText('2 completed')).toBeVisible();
  const links = article.getByRole('link', { name: '补丁' });
  await expect(links.first()).toHaveAttribute('href', 'https://reader.test/private-now');
  await expect(links.last()).toHaveAttribute('href', 'https://reader.test/private-two');
  const first = article.locator('#first');
  const snapshot = await first.innerHTML();
  await first.evaluate(node => node.replaceWith(node.cloneNode(true)));
  await expect(article.locator('p')).toHaveText([source + result, source + result]);
  await expect(links).toHaveCount(2);
  await first.evaluate(node => { node.innerHTML = '<p>New comment.</p>'; });
  await expect(panel.getByText('1 skipped')).toBeVisible();
  await first.evaluate((node, html) => node.querySelector('p')!.append(
    new DOMParser().parseFromString(html, 'text/html').querySelector('span')!,
  ), snapshot);
  await expect(panel.getByText('3 / 3')).toBeVisible();
  await expect(panel.getByText('2 completed')).toBeVisible();
  await expect(article.locator('p')).toHaveText(['New comment.新评论。', source + result]);
  await expect(links).toHaveCount(1);
  await expect(links).toHaveAttribute('href', 'https://reader.test/private-two');
  await panel.getByRole('button', { name: 'Cancel' }).click();
  await first.evaluate((node, html) => node.insertAdjacentHTML('beforeend', html), snapshot);
  await panel.getByRole('button', { name: 'Restore original' }).click();
  await expect(article.locator('p')).toHaveText(['New comment.', source, source]);
  await expect(links).toHaveCount(0);
  expect(sent).toEqual([[source], ['New comment.']]);
});

test('C27/C30 · changing nested text, an address or the translated anchor cannot replace a verified link', async ({ extension }) => {
  const { article, panel, sent } = await discussion(extension, comment('private-fix'));
  const patch = article.getByRole('link', { name: '补丁' });
  const check = async () => {
    await expect(patch).toHaveAttribute('href', 'https://reader.test/private-fix');
    await expect(article.locator('p')).toHaveText(source + result);
  };
  await check();
  await patch.locator('em').evaluate(node => { node.firstChild!.textContent = 'Changed'; });
  await check();
  await patch.evaluate(node => node.setAttribute('href', '/stale'));
  await check();
  // Identical markup does not copy the activation guard.
  await patch.evaluate(node => node.replaceWith(node.cloneNode(true)));
  await check();
  await panel.getByRole('button', { name: 'Cancel' }).click();
  await panel.close();
  await article.getByRole('link', { name: 'patch' }).evaluate(node => node.setAttribute('href', '#current'));
  await patch.click();
  await expect(article).toHaveURL(/#current$/);
  await extension.shortcut('Y');
  await expect(article.locator('p')).toHaveText(source);
  await expect(article.getByRole('link')).toHaveCount(1);
  expect(sent).toEqual([[source]]);
});

test('C30 · a site rebuilding linked comments gets three automatic repairs and a local manual recovery', async ({ extension }) => {
  const html = comment('private-budget');
  const { article, panel, sent } = await discussion(extension, `<article>${html}</article>`);
  const thread = article.locator('article');
  const link = article.getByRole('link', { name: '补丁' });
  await expect(link).toBeVisible();
  const repairs = await thread.evaluate(async (node, html) => {
    let count = 0;
    const observer = new MutationObserver(() => {
      if (count < 10 && node.querySelector('span a')) {
        count++;
        node.innerHTML = html;
      }
    });
    observer.observe(node, { childList: true, subtree: true });
    node.innerHTML = html;
    await new Promise(resolve => setTimeout(resolve, 1200));
    observer.disconnect();
    return count;
  }, html);
  expect(repairs).toBe(3);
  await expect(panel.getByText('1 / 1')).toBeVisible();
  await expect(panel.getByText('1 failed')).toBeVisible();
  await panel.close();
  const retry = article.getByRole('button', { name: 'Retry' });
  await retry.click();
  await expect(link).toHaveAttribute('href', 'https://reader.test/private-budget');
  const reopened = await extension.openPopup(article);
  await expect(reopened.getByText('1 completed')).toBeVisible();
  await thread.evaluate((node, html) => { node.innerHTML = html; }, html);
  await expect(retry).toBeVisible();
  await thread.evaluate((node, html) => { node.innerHTML = html; }, html);
  await article.waitForTimeout(1200);
  await expect(thread).toHaveText(source);
  await expect(reopened.getByText('1 / 1')).toBeVisible();
  await expect(reopened.getByText('1 failed')).toBeVisible();
  await reopened.getByRole('button', { name: 'Restore original' }).click();
  await expect(thread).toHaveText(source);
  expect(sent).toEqual([[source]]);
});

for (const restore of ['panel', 'shortcut']) {
  test(`C29/C30 · ${restore} restores a cancelled discussion without discarding site nodes inside nested originals and copies`, async ({ extension }) => {
    const { article, panel, sent } = await discussion(extension,
      `<style>p {display:flex}</style>${comment('private-copy')}<nav>
        <input aria-label="First"><input aria-label="Second"><button>Keep</button><em>Note</em></nav>`);
    const paragraph = article.locator('p');
    const first = article.getByLabel('First');
    const second = article.getByLabel('Second');
    await first.fill('Draft one');
    await second.fill('Draft two');
    await expect(panel.getByText('1 completed')).toBeVisible();
    await expect(paragraph).toHaveCSS('flex-wrap', 'wrap');
    const snapshot = await paragraph.innerHTML();
    await article.evaluate(() => {
      const first = document.querySelector('input')!;
      const button = document.querySelector('button')!;
      button.addEventListener('click', () => { first.value += '!'; });
      document.querySelector('span em')!.append(first, button, 'Site text.');
    });
    await expect(article.getByRole('link', { name: '补丁', exact: true })).toHaveCount(1);
    await expect(first).toHaveValue('Draft one');
    await first.evaluate(node => document.querySelector('nav')!.append(node));
    await article.waitForTimeout(1200);
    await expect(panel.getByText('1 / 1')).toBeVisible();
    await panel.getByRole('button', { name: 'Cancel' }).click();
    await expect(panel.getByRole('heading', { name: 'Cancelled' })).toBeVisible();
    await paragraph.evaluate((node, snapshot) => {
      const copy = new DOMParser().parseFromString(snapshot, 'text/html').querySelector('span')!;
      const field = document.querySelector('input[aria-label="Second"]') as HTMLInputElement;
      const note = document.querySelector('nav em')!;
      note.addEventListener('click', () => { field.value += '?'; });
      copy.querySelector('em')!.prepend(field, note, 'New note.');
      node.append(copy);
    }, snapshot);
    if (restore === 'panel') await panel.getByRole('button', { name: 'Restore original' }).click();
    await panel.close();
    if (restore === 'shortcut') await extension.shortcut('Y');
    await expect(paragraph).toHaveCSS('flex-wrap', 'nowrap');
    await expect(paragraph).toHaveText(source + 'KeepSite text.NoteNew note.');
    await expect(article.getByRole('link')).toHaveCount(1);
    await expect(first).toHaveValue('Draft one');
    await expect(second).toHaveValue('Draft two');
    await article.getByRole('button', { name: 'Keep' }).click();
    await article.getByText('Note', { exact: true }).click();
    await expect(first).toHaveValue('Draft one!');
    await expect(second).toHaveValue('Draft two?');
    expect(sent).toEqual([[source]]);
  });
}

test('C30 · extracted translation fragments cannot become new prose or a look-up after cancellation', async ({ extension }) => {
  const { article, panel, sent } = await discussion(extension, comment('private-move'));
  const paragraph = article.locator('p');
  await expect(paragraph).toHaveText(source + result);
  await paragraph.evaluate(node => node.prepend(node.querySelector('span em')!));
  await expect(paragraph).toHaveText(source + result);
  await article.waitForTimeout(1200);
  await expect(panel.getByText('1 / 1')).toBeVisible();
  await panel.getByRole('button', { name: 'Cancel' }).click();
  await panel.close();
  await paragraph.evaluate(node => {
    const output = node.querySelector('span')!;
    node.prepend(output.firstChild!, output.querySelector('a')!);
  });
  await paragraph.locator('a').filter({ hasText: '补丁' }).selectText();
  await article.waitForTimeout(300);
  await expect(selectionButton(article)).toHaveCount(0);
  await extension.shortcut('Y');
  await expect(paragraph).toHaveText(source);
  await expect(paragraph.locator('a')).toHaveCount(1);
  expect(sent).toEqual([[source]]);
});

test('C27/C30 · equivalent source anchors do not force a write-back loop or retain the old activation target', async ({ extension }) => {
  const { article, panel, sent } = await discussion(extension, comment('private-live'));
  const paragraph = article.locator('p');
  await expect(paragraph).toHaveText(source + result);
  const rewrites = await paragraph.evaluate(async node => {
    const replaceLink = () => {
      const anchor = node.querySelector('a')!;
      anchor.replaceWith(anchor.cloneNode(true));
    };
    let count = 0;
    const observer = new MutationObserver(records => {
      if (count < 10 && records.some(record => [...record.addedNodes].some(child => child instanceof HTMLSpanElement))) {
        count++;
        replaceLink();
      }
    });
    observer.observe(node, { childList: true, subtree: true });
    replaceLink();
    await new Promise(resolve => setTimeout(resolve, 300));
    observer.disconnect();
    return count;
  });
  expect(rewrites).toBe(0);
  await panel.getByRole('button', { name: 'Cancel' }).click();
  await panel.close();
  await article.getByRole('link', { name: 'patch' }).evaluate(node => node.setAttribute('href', '#live'));
  await article.getByRole('link', { name: '补丁' }).click();
  await expect(article).toHaveURL(/#live$/);
  await extension.shortcut('Y');
  await expect(paragraph).toHaveText(source);
  expect(sent).toEqual([[source]]);
});

test('C30 · matching website emphasis retains its listener when inserted before an identical translated label', async ({ extension }) => {
  const { article, panel, sent } = await discussion(extension, `${comment('private-note')}<nav><em>&#x8865;&#x4e01;</em></nav>`);
  await expect(panel.getByText('1 completed')).toBeVisible();
  await article.evaluate(() => {
    const label = document.querySelector('nav em')!;
    label.addEventListener('click', () => { document.title = 'Still live'; });
    document.querySelector('span a')!.prepend(label);
  });
  await panel.getByRole('button', { name: 'Restore original' }).click();
  await panel.close();
  await expect(article.locator('p')).toHaveText(source + '补丁');
  await article.getByText('补丁', { exact: true }).click();
  await expect(article).toHaveTitle('Still live');
  expect(sent).toEqual([[source]]);
});

test('C30 · a failed linked comment keeps its repair limit through a blank intermediate redraw', async ({ extension }) => {
  const html = comment('private-error');
  const article = await openArticle(extension, html);
  const sent: string[][] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    sent.push(paragraphs.map(p => p.text));
    return [];
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  const paragraph = article.locator('p');
  const retry = article.getByRole('button', { name: 'Retry' });
  await expect(retry).toBeVisible();
  for (let i = 0; i < 3; i++) {
    await paragraph.evaluate(node => node.replaceWith(node.cloneNode(true)));
    await expect(retry).toHaveCount(1);
  }
  await paragraph.evaluate(node => node.replaceChildren());
  await expect(panel.getByText('1 skipped')).toBeVisible();
  await paragraph.evaluate((node, html) => {
    node.innerHTML = new DOMParser().parseFromString(html, 'text/html').querySelector('p')!.innerHTML;
  }, html);
  await expect(panel.getByText('1 failed')).toBeVisible();
  await expect(panel.getByText('1 / 1')).toBeVisible();
  await expect(paragraph).toHaveText(source);
  await expect(retry).toHaveCount(0);
  await panel.getByRole('button', { name: 'Restore original' }).click();
  await expect(paragraph).toHaveText(source);
  expect(sent).toEqual([[source]]);
});

for (const succeeds of [true, false]) {
  test(`C20/C30 · retry ${succeeds ? 'success' : 'failure'} keeps the live site input inside the hint`, async ({ extension }) => {
    const article = await openArticle(extension, '<p>Retry this.</p><input aria-label="Draft">');
    const input = article.getByLabel('Draft');
    await input.fill('Unsaved text');
    const original = await input.elementHandle();
    await input.evaluate(field => field.addEventListener('click', () => { (field as HTMLInputElement).value += '!'; }));
    const sent: string[][] = [];
    mockTranslations(extension, ({ paragraphs }) => {
      sent.push(paragraphs.map(p => p.text));
      return succeeds && sent.length === 2 ? paragraphs.map(({ id }) => ({ id, text: '重试成功' })) : [];
    });
    const panel = await extension.openPopup(article);
    await panel.getByRole('button', { name: 'Translate this page' }).click();
    await extension.answerPermission(true);
    await expect(panel.getByText('1 failed')).toBeVisible();
    await panel.close();
    const retry = article.getByRole('button', { name: 'Retry' });
    await retry.evaluate(button => button.parentElement!.append(document.querySelector('input')!));
    await expect(input).toHaveValue('Unsaved text');
    await retry.click();
    await expect.poll(() => sent.length).toBe(2);
    if (succeeds) await expect(article.locator('p')).toHaveText('Retry this.重试成功');
    else await expect(retry).toBeEnabled();
    expect(await original.evaluate(field => field.isConnected)).toBe(true);
    const reopened = await extension.openPopup(article);
    await reopened.getByRole('button', { name: 'Cancel' }).click();
    await expect(reopened.getByRole('heading', { name: 'Cancelled' })).toBeVisible();
    await expect(input).toHaveValue('Unsaved text');
    if (succeeds) await reopened.getByRole('button', { name: 'Restore original' }).click();
    await reopened.close();
    if (!succeeds) await extension.shortcut('Y');
    await expect(article.locator('p')).toHaveText('Retry this.');
    await expect(article.locator('input')).toHaveCount(1);
    expect(await original.evaluate(field => field === document.querySelector('input'))).toBe(true);
    await input.click();
    await expect(input).toHaveValue('Unsaved text!');
    expect(sent).toEqual([['Retry this.'], ['Retry this.']]);
  });
}

test('C30 · ambiguous copied labels preserve site nodes inserted on either side after cancellation', async ({ extension }) => {
  const { article, panel, sent } = await discussion(extension,
    `<meta charset="utf-8">${comment('private-note')}<nav><em>补丁</em><em>补丁</em></nav>`);
  await expect(panel.getByText('1 completed')).toBeVisible();
  await panel.getByRole('button', { name: 'Cancel' }).click();
  await expect(panel.getByRole('heading', { name: 'Cancelled' })).toBeVisible();
  const labels = await article.locator('nav em').elementHandles();
  await article.evaluate(() => {
    const original = document.querySelector('p span')!;
    document.querySelectorAll('nav em').forEach((label, index) => {
      const copy = original.cloneNode(true) as HTMLElement;
      label.addEventListener('click', () => { document.title += String(index); });
      const clone = copy.querySelector('em')!;
      if (index) clone.after(label);
      else clone.before(label);
      document.querySelector('p')!.append(copy);
    });
  });
  await panel.getByRole('button', { name: 'Restore original' }).click();
  await panel.close();
  await expect(article.locator('p span')).toHaveCount(0);
  await expect(article.getByRole('link')).toHaveCount(1);
  for (const label of labels) {
    expect(await label.evaluate(node => node.isConnected)).toBe(true);
    await label.click();
  }
  await expect(article).toHaveTitle(/01$/);
  expect(sent).toEqual([[source]]);
});

test('C27/C30 · a copied translation with a stale href is removed without losing inserted controls', async ({ extension }) => {
  const { article, panel, sent } = await discussion(extension,
    `${comment('private-patch')}<input aria-label="Draft" value="Unsaved">`);
  const paragraph = article.locator('p');
  await expect(paragraph).toHaveText(source + result);
  await paragraph.evaluate(node => {
    const copy = node.querySelector('span')!.cloneNode(true) as HTMLElement;
    const anchor = copy.querySelector('a')!;
    anchor.href = '/stale';
    anchor.append(document.querySelector('input')!);
    node.append(copy);
  });
  await expect(paragraph.getByRole('link')).toHaveCount(2);
  await expect(paragraph.locator('a[href="/stale"]')).toHaveCount(0);
  await expect(paragraph).toHaveText(source + result);
  await panel.getByRole('button', { name: 'Cancel' }).click();
  await expect(panel.getByRole('heading', { name: 'Cancelled' })).toBeVisible();
  await paragraph.evaluate(node => {
    const copy = node.querySelector('span')!.cloneNode(true) as HTMLElement;
    copy.querySelector('a')!.href = '/stale-after-cancel';
    node.append(copy);
  });
  await panel.getByRole('button', { name: 'Restore original' }).click();
  await expect(paragraph).toHaveText(source);
  await expect(paragraph.getByRole('link')).toHaveCount(1);
  await expect(article.getByLabel('Draft')).toHaveValue('Unsaved');
  expect(sent).toEqual([[source]]);
});

test('C27/C30 · changing a source address during output insertion cannot trigger a repair loop', async ({ extension }) => {
  const { article, panel, sent } = await discussion(extension, comment('private-update'));
  const link = article.getByRole('link', { name: '补丁' });
  await expect(link).toBeVisible();
  const edits = await article.locator('p').evaluate(async node => {
    let rounds = 0;
    const source = node.querySelector('a')!;
    const observer = new MutationObserver(() => {
      if (++rounds < 15) source.href = '#target' + rounds;
    });
    observer.observe(node, { childList: true });
    source.href = '#target0';
    await new Promise(resolve => setTimeout(resolve, 500));
    observer.disconnect();
    return { rounds, href: source.href };
  });
  expect(edits.rounds).toBeLessThanOrEqual(3);
  await expect(link).toHaveJSProperty('href', edits.href);
  await expect(panel.getByText('1 completed')).toBeVisible();
  await panel.close();
  await link.click();
  await expect(article).toHaveURL(edits.href);
  await extension.shortcut('Y');
  await expect(article.locator('p')).toHaveText(source);
  expect(sent).toEqual([[source]]);
});

for (const delay of [0, 30]) {
  test(`C27/C30 · an address observer with a ${delay}ms delay cannot loop on the translated href`, async ({ extension }) => {
    const { article, panel, sent } = await discussion(extension, comment('private-cycle'));
    const paragraph = article.locator('p');
    await expect(paragraph).toHaveText(source + result);
    const rounds = await paragraph.evaluate(async (node, delay) => {
      const original = node.querySelector('a')!;
      let count = 0;
      const observer = new MutationObserver(() => {
        if (++count >= (delay ? 10 : 15)) return;
        const update = () => { original.href = '#reply' + count; };
        if (delay) setTimeout(update, delay);
        else update();
      });
      observer.observe(node.querySelector('span a')!, { attributes: true, attributeFilter: ['href'] });
      original.href = '#start';
      await new Promise(resolve => setTimeout(resolve, delay ? 900 : 300));
      observer.disconnect();
      return count;
    }, delay);
    expect(rounds).toBeLessThanOrEqual(4); // Three updates and a final downgrade to text.
    await expect(paragraph.getByRole('link')).toHaveCount(1);
    await expect(paragraph).toHaveText(source + result);
    await expect(panel.getByText('1 completed')).toBeVisible();
    expect(sent).toEqual([[source]]);
  });
}

for (const cancelled of [false, true]) {
  test(`C30 · replacing a translated emphasis in a ${cancelled ? 'copy after cancellation' : 'live result'} preserves site identity`, async ({ extension }) => {
    const { article, panel, sent } = await discussion(extension,
      `<meta charset="utf-8">${comment('private-note')}<nav><em>补丁</em></nav>`);
    await expect(panel.getByText('1 completed')).toBeVisible();
    const label = await article.locator('nav em').elementHandle();
    if (cancelled) {
      await panel.getByRole('button', { name: 'Cancel' }).click();
      await expect(panel.getByRole('heading', { name: 'Cancelled' })).toBeVisible();
    }
    await label.evaluate((node, cancelled) => {
      node.addEventListener('click', () => { document.title = 'Still live'; });
      const original = document.querySelector('p span')!;
      const destination = cancelled ? original.cloneNode(true) as HTMLElement : original;
      destination.querySelector('em')!.replaceWith(node);
      if (cancelled) document.querySelector('p')!.append(destination);
    }, cancelled);
    await article.waitForTimeout(250);
    expect(await label.evaluate(node => node.isConnected)).toBe(true);
    await panel.getByRole('button', { name: 'Restore original' }).click();
    await panel.close();
    await expect(article.locator('p span')).toHaveCount(0);
    expect(await label.evaluate(node => node.isConnected)).toBe(true);
    await label.click();
    await expect(article).toHaveTitle('Still live');
    await expect(article.locator('p')).toHaveText(source + '补丁');
    expect(sent).toEqual([[source]]);
  });
}
