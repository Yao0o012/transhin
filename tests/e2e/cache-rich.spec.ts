import { cacheEntries } from './cache';
import { expect, test } from './extension';
import { addTerm } from './glossary';
import { openSettings } from './models';
import { addPrompt } from './prompts';
import { mockTranslations, type Paragraph } from './reading';
import { selectionArticle } from './selection';
import type { Page } from '@playwright/test';

type Rich = Paragraph & { formats?: { id: string; kind: string; start: number; end: number }[] };

async function replaceEntry(panel: Page, text: string, version = 1) {
  await expect.poll(() => cacheEntries(panel)).toHaveLength(1);
  const { key, value } = (await cacheEntries(panel))[0]!;
  const row = { ...value, text, version };
  const size = () => Buffer.byteLength(JSON.stringify(key)) + Buffer.byteLength(JSON.stringify(row));
  while (row.bytes !== size()) row.bytes = size();
  await panel.evaluate(({ key, row }) => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('translation-cache');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('entries', 'readwrite');
      tx.objectStore('entries').put(row, key);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = () => reject(tx.error);
    };
  }), { key: String(key), row });
}

test('D06/D08 · replay renumbers protected terms and commands and resolves each reordered link locally', async ({ extension }) => {
  // The first group's ten placeholders shift the next group's offsets by two
  // digits. Removing it later must not affect the remaining group's cache key.
  const lead = '<p>Check ' + 'worker '.repeat(10) + 'first.</p><p>Then wait.</p><p>Finally stop.</p>';
  const body = (version: string) => `<p>Run worker via <code>run  --local</code> for
    <strong><em><a href="#${version}">guide</a></em></strong> and
    <a href="https://docs.test/${version}" target="_blank" data-track="private-tracking">guide</a>.</p>`;
  const article = await selectionArticle(extension, lead + body('previous'));
  const settings = await openSettings(extension, article);
  await settings.getByRole('link', { name: 'Glossary' }).click();
  await addTerm(settings, { source: 'worker', translation: '工作进程' });
  await settings.getByRole('link', { name: 'Custom prompts' }).click();
  await addPrompt(settings, 'Private', 'Short sentences please.');
  await settings.getByRole('button', { name: 'Set as default' }).click();
  await expect(settings.getByText('Default', { exact: true })).toBeVisible();
  await settings.close();

  const visits: string[] = [];
  extension.mockModel('https://docs.test', request => {
    visits.push(request.url);
    return new Response('<title>Reference</title><link rel="icon" href="data:,">', { headers: { 'Content-Type': 'text/html' } });
  });
  const sent: Rich[][] = [];
  mockTranslations(extension, async ({ paragraphs }, request) => {
    sent.push(paragraphs);
    expect(await request.text()).not.toMatch(/--local|worker|工作进程|previous|current|docs\.test|private-tracking|[dD]igest/);
    return paragraphs.map(({ id, text, formats }: Rich) => {
      if (!text.startsWith('Run')) return { id, text: '译' + text };
      const [term, command] = text.match(/\[\[CODE_\d+\]\]/g)!;
      return {
        id, text: `先查指南再查指南，用${command}启动${term}。`,
        formats: formats!.map(({ id, kind }, i) => {
          if (kind === 'code') return { id, start: 10, end: 10 + command!.length };
          return i === 4 ? { id, start: 2, end: 4 } : { id, start: 6, end: 8 };
        }),
      };
    }).reverse();
  });
  const panel = await extension.openPopup(article);
  const start = panel.getByRole('button', { name: 'Translate this page' });
  const links = article.getByRole('link', { name: '指南' });
  const result = article.locator('p > span[data-transhin]').last();
  for (const version of ['previous', 'current']) {
    await start.click();
    await expect(result).toHaveText('先查指南再查指南，用run  --local启动工作进程。');
    await expect(result.locator('code')).toHaveJSProperty('textContent', 'run  --local');
    await expect(result.locator('strong em a')).toHaveText('指南');
    await expect(links).toHaveCount(2);
    await expect(links.first()).toHaveAttribute('href', 'https://docs.test/' + version);
    await expect(links.last()).toHaveAttribute('href', 'https://reader.test/article?private-token#' + version);
    expect(visits).toEqual([]);
    expect(sent).toHaveLength(1);
    if (version === 'previous') {
      const stored = async () => (await cacheEntries(panel)).find(({ value }) => value.text.includes('先查指南'));
      await expect.poll(stored).toBeDefined();
      expect(sent[0]!.at(-1)?.text).toBe('Run [[CODE_10]] via [[CODE_11]] for guide and guide.');
      const record = JSON.stringify(await cacheEntries(panel));
      expect(record).toContain('[[CODE_0]]');
      expect(record).toContain('[[CODE_1]]');
      expect(record).not.toMatch(/CODE_1[01]|--local|worker|工作进程|previous|docs\.test|private-tracking|Short sentences|synthetic-reading-key/);
      for (const { id } of sent[0]!) expect(record).not.toContain(id);
      await panel.getByRole('button', { name: 'Restore original' }).click();
      await article.evaluate(html => { document.body.innerHTML = html; }, body('current'));
    }
  }
  await panel.close();
  await links.last().press('Enter');
  await expect(article).toHaveURL(/#current$/);
  const [reference] = await Promise.all([article.waitForEvent('popup'), links.first().click()]);
  await expect(reference).toHaveTitle('Reference');
  await reference.close();
  expect(visits).toEqual(['https://docs.test/current']);
  expect(sent).toHaveLength(1);
});

test('D11 · remove corrupt protected entries before sending a replacement request', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Run <code>check  --safe</code>.</p>');
  const panel = await extension.openPopup(article);
  const stale: number[] = [];
  mockTranslations(extension, async ({ paragraphs }) => {
    stale.push((await cacheEntries(panel)).length);
    return paragraphs.map(({ id, text, formats }: Rich) => ({ id, text: text.replace('Run ', '尝试运行'), formats }));
  });
  const translate = async (calls: number) => {
    await panel.getByRole('button', { name: 'Translate this page' }).click();
    await expect(article.locator('p')).toHaveText('Run check  --safe.尝试运行check  --safe.');
    expect(stale).toEqual(Array(calls).fill(0));
    await panel.getByRole('button', { name: 'Restore original' }).click();
  };
  await translate(1);
  const invalid = [
    { text: '缺失标识。' },
    { text: '伪造[[CODE_1]]。' },
    { text: '重复[[CODE_0]][[CODE_0]]。' },
    { text: '[[CODE_0]]。\u200b' },
    { text: '回显[[CODE_0]]synthetic-reading-key' },
    { text: '错误归属[[CODE_0]]。', id: 'other-paragraph' },
  ];
  let calls = 1;
  for (const entry of invalid) {
    await replaceEntry(panel, JSON.stringify(entry));
    await translate(++calls);
  }
  await replaceEntry(panel, '{');
  await translate(++calls);
  await replaceEntry(panel, JSON.stringify({ text: '旧协议[[CODE_0]]。' }), 0);
  await translate(++calls);
  await translate(calls);
});

test('D11/D23 · a damaged range loses formatting only and model HTML always stays literal', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Check <a href="/local">guide</a>.</p>');
  const html = '查看指南。<img src="https://untrusted.test" onerror="document.title=1">';
  let sent = 0;
  mockTranslations(extension, ({ paragraphs }) => {
    sent++;
    return paragraphs.map(({ id, formats }: Rich) => ({
      id, text: html, formats: formats!.map(({ id }) => ({ id, start: 2, end: 4 })),
    }));
  });
  const panel = await extension.openPopup(article);
  const start = panel.getByRole('button', { name: 'Translate this page' });
  await start.click();
  const output = article.locator('p > span[data-transhin]');
  await expect(output).toHaveText(html);
  await expect(output.getByRole('link', { name: '指南' })).toHaveAttribute('href', 'https://reader.test/local');
  for (const range of [[2, 4, { href: 'https://untrusted.test' }], [2, 1000], [5, html.length]]) {
    await panel.getByRole('button', { name: 'Restore original' }).click();
    await replaceEntry(panel, JSON.stringify({ text: html, ranges: [range] }));
    await start.click();
    await expect(output).toHaveText(html);
    await expect(output.locator('*')).toHaveCount(0);
    await expect(panel.getByText('1 completed')).toBeVisible();
    expect(sent).toBe(1);
  }
  await expect(article).toHaveTitle('');
  expect(extension.requests.some(url => url.includes('untrusted.test'))).toBe(false);
});

test('D08 · HTTP rereads distinguish literal whitespace, term boundaries, format kind and range', async ({ extension }) => {
  const article = await selectionArticle(extension, '');
  const settings = await openSettings(extension, article);
  await settings.getByRole('link', { name: 'Glossary' }).click();
  await addTerm(settings, { source: 'worker', translation: '进程' });
  await settings.close();
  await article.route('http://reader.test/guide', route => route.fulfill({ contentType: 'text/html', body: '<p></p>' }));
  await article.goto('http://reader.test/guide');
  const panel = await extension.openPopup(article);
  const sent: Rich[][] = [];
  mockTranslations(extension, ({ paragraphs }) => {
    sent.push(paragraphs);
    return paragraphs.map(({ id, text, formats }: Rich) => ({ id, text: text.replace('Run', '启动它'), formats }));
  });
  const base = 'Run worker using <code>run  --local</code> at <em>blue</em> port.';
  const literal = base.replace('  ', ' ');
  const split = literal.replace('worker', 'wor<span hidden>private</span>ker');
  const kind = split.replaceAll('em>', 'strong>');
  const moved = kind.replace('<strong>blue</strong> port', 'blue <strong>port</strong>');
  const paragraph = article.locator('p');
  for (const [markup, calls, translated] of [
    [base, 1, '进程'], [base, 1, '进程'], [literal, 2, '进程'], [split, 3, 'worker'],
    [kind, 4, 'worker'], [moved, 5, 'worker'], [base, 5, '进程'],
  ] as const) {
    await paragraph.evaluate((node, html) => { node.innerHTML = html; }, markup);
    await panel.getByRole('button', { name: 'Translate this page' }).click();
    const result = paragraph.locator('span[data-transhin]');
    await expect(result).toHaveJSProperty('textContent', '启动它 ' + translated + ' using '
      + (markup === base ? 'run  --local' : 'run --local') + ' at blue port.');
    await expect(result.locator(markup.includes('strong') ? 'strong' : 'em')).toHaveText(markup === moved ? 'port' : 'blue');
    await expect.poll(() => cacheEntries(panel)).toHaveLength(calls);
    expect(sent).toHaveLength(calls);
    await panel.getByRole('button', { name: 'Restore original' }).click();
  }
  const protectedInput = 'Run [[CODE_0]] using [[CODE_1]] at blue port.';
  const interrupted = 'Run worker using [[CODE_0]] at blue port.';
  expect(sent.map(batch => batch.map(p => p.text))).toEqual([
    [protectedInput], [protectedInput], [interrupted], [interrupted], [interrupted],
  ]);
  for (const batch of sent) expect(Object.keys(batch[0]!).sort()).toEqual(['formats', 'id', 'text']);
  expect(JSON.stringify(sent)).not.toMatch(/--local|private|进程/);
  expect(JSON.stringify(await cacheEntries(panel))).not.toMatch(/--local|private|进程/);
});

test('D08 · network and cache each allow three reattachments and three address updates, preserving moved site controls', async ({ extension }) => {
  const article = await selectionArticle(extension, `<p>Check <a href="#first"><em>guide</em></a>.</p>
    <nav><input aria-label="Draft"><button>Keep</button></nav>`);
  let sent = 0;
  mockTranslations(extension, ({ paragraphs }) => {
    sent++;
    return paragraphs.map(({ id, formats }: Rich) => ({
      id, text: '查看指南。', formats: formats!.map(({ id }) => ({ id, start: 2, end: 4 })),
    }));
  });
  let panel = await extension.openPopup(article);
  const output = article.locator('p > span[data-transhin]');
  const link = output.getByRole('link', { name: '指南' });
  const source = article.locator('p > a');
  const field = article.getByLabel('Draft');
  const keep = article.getByRole('button', { name: 'Keep' });
  await keep.evaluate(node => {
    const field = document.querySelector('input')!;
    field.value = 'Edited';
    node.addEventListener('click', () => { field.value += '!'; });
  });
  for (const mode of ['sent', 'cached']) {
    await panel.getByRole('button', { name: 'Translate this page' }).click();
    await expect(link).toBeVisible();
    for (const i of [1, 2, 3]) {
      const hash = '#' + mode + i;
      await source.evaluate((node, hash) => node.setAttribute('href', hash), hash);
      await expect(link).toHaveAttribute('href', 'https://reader.test/article?private-token' + hash);
      await output.evaluate(node => node.remove());
      await expect(link).toHaveAttribute('href', 'https://reader.test/article?private-token' + hash);
    }
    await source.evaluate(node => node.setAttribute('href', '#fourth'));
    await expect(link).toHaveCount(0);
    await expect(output).toHaveText('查看指南。');
    await output.evaluate(node => node.remove());
    await expect(panel.getByText('1 failed')).toBeVisible();
    await panel.close();
    await article.getByRole('button', { name: 'Retry' }).click();
    await expect(output).toHaveText('查看指南。');
    await expect(link).toHaveCount(0);
    panel = await extension.openPopup(article);
    await panel.getByRole('button', { name: 'Cancel' }).click();
    await expect(panel.getByRole('heading', { name: 'Cancelled' })).toBeVisible();
    if (mode === 'cached') await output.evaluate(node => {
      node.append(document.querySelector('input')!, document.querySelector('button')!);
    });
    await panel.getByRole('button', { name: 'Restore original' }).click();
    await expect(output).toHaveCount(0);
    await expect(source).toHaveText('guide');
    expect(sent).toBe(1);
  }
  await panel.close();
  await expect(field).toHaveValue('Edited');
  await keep.click();
  await expect(field).toHaveValue('Edited!');
});

test('D08/D41 · model echoes of private prompt text or request IDs cannot enter the page cache', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Check <em>manual</em>.</p>');
  const settings = await openSettings(extension, article);
  await settings.getByRole('link', { name: 'Custom prompts' }).click();
  const prompt = 'Private request.\nPlease write briefly.';
  await addPrompt(settings, 'Private', prompt);
  await settings.getByRole('button', { name: 'Set as default' }).click();
  await expect(settings.getByText('Default', { exact: true })).toBeVisible();
  await settings.close();
  let sent = 0;
  mockTranslations(extension, async ({ paragraphs }, request) => {
    expect(JSON.parse((await request.json()).messages[1].content).prompt).toBe(prompt);
    sent++;
    return paragraphs.map(({ id }) => ({ id, text: '阅读手册。' + (sent === 1 ? prompt : sent === 2 ? id : '') }));
  });
  const panel = await extension.openPopup(article);
  for (const expected of [1, 2, 3, 3]) {
    await panel.getByRole('button', { name: 'Translate this page' }).click();
    await expect(article.locator('p > span[data-transhin]')).toContainText('阅读手册。');
    await panel.getByRole('button', { name: 'Restore original' }).click();
    expect(sent).toBe(expected);
    if (expected < 3) expect(await cacheEntries(panel)).toEqual([]);
  }
  const records = await cacheEntries(panel);
  expect(records).toHaveLength(1);
  expect(records[0]!.value.text).toBe(JSON.stringify({ text: '阅读手册。' }));
});
