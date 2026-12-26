import type { Page } from '@playwright/test';
import { expect, test, type Extension } from './extension';
import { customModel, notes, openSettings, saveModel } from './models';
import { singleParagraph, translationRequest } from './reading';
import { addTerm } from './glossary';
import { allowModel, selectionArticle } from './selection';

const local = { ...notes, baseUrl: 'https://localhost:11434/v1' };
const today = (panel: Page) => panel.getByRole('region', { name: 'Today' });
const page = (panel: Page) => panel.getByRole('region', { name: 'This page' });
const waiting = (panel: Page) => panel.getByRole('heading', { name: 'Waiting for token settlement' });

function translated(id: string, usage: Record<string, number>) {
  const content = JSON.stringify({ translations: [{ id, text: '译文。' }] });
  return Response.json({ usage, choices: [{ message: { content } }] });
}

async function setLimit(settings: Page, tokens: number) {
  await settings.getByRole('link', { name: 'Usage and performance' }).click();
  await settings.getByLabel('Tokens per day').fill(String(tokens));
  await settings.getByRole('button', { name: 'Save token limits' }).click();
  await expect(settings.getByText('Token limits saved')).toBeVisible();
}

async function competition(extension: Extension) {
  const settings = extension.context.pages()[0]!;
  await settings.goto(`chrome-extension://${extension.id}/options.html`);
  await saveModel(settings);
  await allowModel(extension, settings);
  await settings.getByRole('button', { name: 'Add model' }).click();
  await saveModel(settings, local);
  await allowModel(extension, settings, local);
  await setLimit(settings, 10000);

  const calls: { text: string; model: string; reserved: number }[] = [];
  const release = Promise.withResolvers<Record<string, number>>();
  const finish = Promise.withResolvers<void>();
  const sample = Promise.withResolvers<void>();
  let active = 0, peak = 0, overhead = 0;
  for (const model of [customModel, local]) {
    extension.mockModel(model.baseUrl, async request => {
      peak = Math.max(peak, ++active);
      request.signal.addEventListener('abort', () => { active--; });
      const { messages } = await request.clone().json();
      const bytes = Buffer.byteLength(JSON.stringify(messages));
      const reserved = 2 * Math.ceil(bytes / 3);
      if (messages[1].content === 'Good morning.') {
        calls.push({ text: 'Good morning.', model: model.name, reserved });
        await sample.promise;
        return Response.json({ usage: { total_tokens: 12 }, choices: [{ message: { content: '早安' } }] });
      }
      const { id, text } = singleParagraph((await translationRequest(request)).paragraphs);
      if (text === 'Initial reading.') {
        overhead = bytes - Buffer.byteLength(text);
        return translated(id, { total_tokens: 7000 });
      }
      calls.push({ text, model: model.name, reserved });
      if (model === customModel) return translated(id, await release.promise);
      await finish.promise;
      return translated(id, { total_tokens: 800 });
    });
  }

  async function start(path: string, text: string, model = customModel) {
    const url = 'https://reader.test/' + path;
    extension.mockModel(url, () => new Response(`<p>${text}</p>`, { headers: { 'Content-Type': 'text/html' } }));
    const [article] = await Promise.all([
      extension.context.waitForEvent('page'),
      settings.evaluate(url => chrome.windows.create({ url }), url),
    ]);
    await article.waitForURL(url);
    const panel = await extension.openPopup(article);
    if (model !== customModel) await panel.getByRole('combobox', { name: 'Model', exact: true }).selectOption({ label: model.name });
    await panel.getByRole('button', { name: 'Translate this page' }).click();
    return { article, panel };
  }
  const seed = await start('seed', 'Initial reading.');
  await expect(today(seed.panel)).toContainText('7000 tokens');
  await seed.panel.close();
  await seed.article.close();

  // Calibrate the two plain paragraphs against actual message bytes, including the prompt and IDs.
  const firstText = 'First reading. '.padEnd(3000 - overhead, 'a');
  const secondText = 'Second reading. '.padEnd(2250 - overhead, 'b');
  const first = await start('first', firstText);
  await expect(today(first.panel)).toContainText('Reserved 2000');
  await first.panel.close();
  const { article, panel } = await start('second', secondText, local);
  await expect(waiting(panel)).toBeVisible();
  await expect(panel.getByText('1 pending')).toBeVisible();
  await expect(today(panel)).toContainText('Reserved 2000');
  await expect(page(panel)).toContainText('Reserved 0');
  expect(calls).toEqual([{ text: firstText, model: customModel.name, reserved: 2000 }]);
  return { article, panel, calls, release, finish, secondText, settings, sample, get peak() { return peak; } };
}

test('D34 · only a settled 600 + 400 frees enough of the shared daily limit for the second window', async ({ extension }) => {
  const { panel, calls, release, finish, secondText } = await competition(extension);
  release.resolve({ prompt_tokens: 600, completion_tokens: 400 });
  await expect(today(panel)).toContainText('8000 tokens');
  await expect(page(panel)).toContainText('Reserved 1500');
  await expect(today(panel)).toContainText('Reserved 1500');
  await expect.poll(() => calls[1]).toEqual({ text: secondText, model: local.name, reserved: 1500 });
  finish.resolve();
  await expect(panel.getByText('1 completed')).toBeVisible();
  await expect(today(panel)).toContainText('8800 tokens');
  await expect(page(panel)).toContainText('800 tokens');
  for (const scope of [today(panel), page(panel)]) await expect(scope).toContainText('Reserved 0');
  expect(calls).toHaveLength(2);
});

test('D34/D36 · an overrun turns settlement waiting into an explicit daily pause, without a partial reservation', async ({ extension }) => {
  const { panel, calls, release } = await competition(extension);
  release.resolve({ total_tokens: 3200 });
  await expect(panel.getByRole('alert')).toContainText(/Daily limit.*1500 tokens/);
  await expect(panel.getByRole('heading', { name: 'Paused' })).toBeVisible();
  await expect(today(panel)).toContainText('10200 tokens');
  await expect(today(panel)).toContainText('Over by 200 tokens');
  await expect(page(panel)).toContainText('Model requests 0');
  for (const scope of [today(panel), page(panel)]) await expect(scope).toContainText('Reserved 0');
  expect(calls).toHaveLength(1);
});

test('D21/D22/D34 · a blocked page yields its only loopback slot to a smaller sample, then waits its turn', async ({ extension }) => {
  const run = await competition(extension);
  const { panel, settings, sample, release, calls, finish, article } = run;
  await panel.close();
  await settings.bringToFront();
  await settings.getByRole('link', { name: 'Models' }).click();
  await settings.getByRole('button', { name: 'Edit Notes' }).click();
  await settings.getByRole('button', { name: 'Test translation' }).click();
  await expect.poll(() => calls[1]).toEqual({ text: 'Good morning.', model: local.name, reserved: 92 });
  const reopened = await extension.openPopup(article);
  await expect(waiting(reopened)).toBeVisible();
  await expect(today(reopened)).toContainText('Reserved 2092');
  release.resolve({ total_tokens: 1000 });
  await expect(today(reopened)).toContainText('8000 tokens');
  await expect(waiting(reopened)).toHaveCount(0);
  await expect(today(reopened)).toContainText('Reserved 92');
  await expect(page(reopened)).toContainText('Reserved 0');
  expect(calls).toHaveLength(2);
  sample.resolve();
  await expect(settings.getByText('早安')).toBeVisible();
  await expect.poll(() => calls[2]?.reserved).toBe(1500);
  await expect(today(reopened)).toContainText('Reserved 1500');
  finish.resolve();
  await expect(reopened.getByText('1 completed')).toBeVisible();
  await expect(today(reopened)).toContainText('8812 tokens');
  await expect(today(reopened)).toContainText('Reserved 0');
  expect(calls).toHaveLength(3);
  expect(run.peak).toBe(2);
});

for (const action of ['Pause', 'Cancel'] as const) {
  test(`D36 · ${action} takes priority over daily settlement`, async ({ extension }) => {
    const { panel, calls, release, finish } = await competition(extension);
    await panel.getByRole('button', { name: action }).click();
    const heading = panel.getByRole('heading', { name: action === 'Pause' ? 'Paused' : 'Cancelled' });
    await expect(heading).toBeVisible();
    release.resolve({ total_tokens: 1000 });
    await expect(today(panel)).toContainText('8000 tokens');
    await expect(today(panel)).toContainText('Reserved 0');
    await expect(heading).toBeVisible();
    expect(calls).toHaveLength(1);
    if (action === 'Pause') {
      await panel.getByRole('button', { name: 'Resume' }).click();
      await expect.poll(() => calls[1]?.reserved).toBe(1500);
      finish.resolve();
      await expect(panel.getByText('1 completed')).toBeVisible();
    } else {
      await expect(panel.getByText('1 cancelled')).toBeVisible();
      await expect(page(panel)).toContainText('Model requests 0');
    }
  });
}

test('D22 · an inactive page does not dispatch after settlement until reactivated', async ({ extension }) => {
  const { panel, article, settings, calls, release, finish } = await competition(extension);
  await panel.close();
  const tabId = await settings.evaluate(async url => {
    const tab = (await chrome.tabs.query({ active: true })).find(tab => tab.url === url);
    await chrome.tabs.create({ active: true, windowId: tab!.windowId, url: 'about:blank' });
    return tab!.id!;
  }, article.url());
  await expect.poll(() => settings.evaluate(async id => (await chrome.tabs.get(id)).active, tabId)).toBe(false);
  release.resolve({ total_tokens: 1000 });
  await expect(today(settings)).toContainText('8000 tokens');
  await expect(today(settings)).toContainText('Reserved 0');
  expect(calls).toHaveLength(1);
  await article.bringToFront();
  await expect.poll(() => calls[1]?.reserved).toBe(1500);
  finish.resolve();
  await expect(article.locator('p')).toContainText('译文。');
});

test('D33/D36 · a new daily cap one token too low is checked after settlement', async ({ extension }) => {
  const { panel, settings, article, calls, release } = await competition(extension);
  await panel.close();
  await settings.bringToFront();
  await setLimit(settings, 9499);
  release.resolve({ total_tokens: 1000 });
  const reopened = await extension.openPopup(article);
  await expect(reopened.getByRole('alert')).toContainText(/Daily limit.*1500 tokens/);
  await expect(today(reopened)).toContainText('Available 1499');
  await expect(page(reopened)).toContainText('Reserved 0');
  expect(calls).toHaveLength(1);
});

test('D34 · a rule change while waiting stops the old page, even if the other reservation disappears', async ({ extension }) => {
  const { panel, article, settings, calls, release } = await competition(extension);
  await panel.close();
  await settings.bringToFront();
  await settings.getByRole('link', { name: 'Glossary' }).click();
  await addTerm(settings, { source: 'reading', translation: '阅读' });
  const reopened = await extension.openPopup(article);
  await expect(reopened.getByRole('alert')).toContainText('Translation rules changed');
  release.resolve({ total_tokens: 1000 });
  await expect(today(reopened)).toContainText('Reserved 0');
  await expect(page(reopened)).toContainText('Model requests 0');
  await expect(reopened.getByRole('heading', { name: 'Stopped' })).toBeVisible();
  expect(calls).toHaveLength(1);
});

test('D20/D33 · an exact two-batch page allowance admits a replacement out of order and preserves both retries', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Prime reading.</p>');
  const settings = await openSettings(extension, article);
  const texts = ['Alpha reading.', 'Bravo reading.', 'Delta reading.', 'Gamma reading.'];
  const calls: string[] = [];
  const held = texts.map(() => Promise.withResolvers<void>());
  let active = 0, peak = 0, reserved = 0, failures = 0;
  extension.mockModel(customModel.baseUrl, async request => {
    const { id, text } = singleParagraph((await translationRequest(request)).paragraphs);
    const bytes = Buffer.byteLength(JSON.stringify((await request.json()).messages));
    if (text === 'Prime reading.') {
      reserved = 2 * Math.ceil(bytes / 3);
      return translated(id, { total_tokens: 0 });
    }
    expect(2 * Math.ceil(bytes / 3)).toBe(reserved);
    calls.push(text);
    peak = Math.max(peak, ++active);
    request.signal.addEventListener('abort', () => { active--; });
    await held[texts.indexOf(text)]!.promise;
    if (text === texts[3] && failures++ < 2) {
      return Response.json({ usage: { total_tokens: 0 } }, { status: 503 });
    }
    return translated(id, { total_tokens: 0 });
  });
  const first = await extension.openPopup(article);
  await first.getByRole('button', { name: 'Translate this page' }).click();
  await expect(first.getByText('1 completed')).toBeVisible();
  await first.close();
  await settings.bringToFront();
  await settings.getByRole('link', { name: 'Usage and performance' }).click();
  await settings.getByLabel('Tokens per page').fill(String(reserved * 2));
  await settings.getByRole('button', { name: 'Save token limits' }).click();
  await expect(settings.getByText('Token limits saved')).toBeVisible();
  const panel = await extension.openPopup(article);
  await article.evaluate(texts => {
    for (const text of texts) document.body.insertAdjacentHTML('beforeend', `<article><p>${text}</p></article>`);
  }, texts);
  await expect(waiting(panel)).toBeVisible();
  await expect(panel.getByText('4 pending')).toBeVisible();
  for (const scope of [page(panel), today(panel)]) await expect(scope).toContainText('Reserved ' + reserved * 2);
  expect(calls).toEqual(texts.slice(0, 2));
  held[1]!.resolve();
  await expect.poll(() => calls).toEqual(texts.slice(0, 3));
  await expect(waiting(panel)).toBeVisible();
  await expect(panel.getByText('3 pending')).toBeVisible();
  held[2]!.resolve();
  held[3]!.resolve();
  await expect(panel.getByText('4 completed')).toBeVisible();
  expect(calls).toEqual([...texts, texts[3], texts[3]]);
  expect(peak).toBe(2);
  held[0]!.resolve();
  await expect(panel.getByText('5 completed')).toBeVisible();
  for (const scope of [page(panel), today(panel)]) {
    await expect(scope).toContainText('Reserved 0');
    await expect(scope).toContainText('Model requests 7');
  }
  await expect(article.locator('article p')).toHaveText(texts.map(text => text + '译文。'));
});

test('D34 · two live windows race for the last daily allowance on separate profiles', async ({ extension }) => {
  const first = await selectionArticle(extension, '<main></main>');
  const settings = await openSettings(extension, first);
  await settings.getByRole('button', { name: 'Add model' }).click();
  await saveModel(settings, local);
  await allowModel(extension, settings, local);
  await setLimit(settings, 1000);

  const release = Promise.withResolvers<void>();
  const calls: { text: string; reserved: number }[] = [];
  for (const model of [customModel, local]) {
    extension.mockModel(model.baseUrl, async request => {
      const { id, text } = singleParagraph((await translationRequest(request)).paragraphs);
      const bytes = Buffer.byteLength(JSON.stringify((await request.json()).messages));
      calls.push({ text, reserved: 2 * Math.ceil(bytes / 3) });
      await release.promise;
      return translated(id, { total_tokens: 1000 });
    });
  }
  const url = 'https://reader.test/race';
  extension.mockModel(url, () => new Response('<main></main>', { headers: { 'Content-Type': 'text/html' } }));
  const [second] = await Promise.all([
    extension.context.waitForEvent('page'),
    settings.evaluate(url => chrome.windows.create({ url }), url),
  ]);
  await second.waitForURL(url);
  const windows = [first, second];
  const texts = ['Alpha chapter.', 'Bravo chapter.'];
  for (const article of windows) {
    const panel = await extension.openPopup(article);
    if (article === second) await panel.getByRole('combobox', { name: 'Model', exact: true }).selectOption({ label: local.name });
    await panel.getByRole('button', { name: 'Translate this page' }).click();
    await expect(panel.getByRole('heading', { name: 'Waiting for new text' })).toBeVisible();
    await panel.close();
  }
  await Promise.all(windows.map((article, i) => article.evaluate(text => {
    document.body.insertAdjacentHTML('beforeend', `<p>${text}</p>`);
  }, texts[i]!)));
  await expect.poll(() => calls.length).toBe(1);
  const { text, reserved } = calls[0]!;
  expect(reserved).toBeGreaterThan(500);
  const winner = await extension.openPopup(windows[texts.indexOf(text)]!);
  await expect(page(winner)).toContainText('Reserved ' + reserved);
  await expect(today(winner)).toContainText('Reserved ' + reserved);
  await winner.close();
  const other = await extension.openPopup(windows[1 - texts.indexOf(text)]!);
  await expect(waiting(other)).toBeVisible();
  await expect(today(other)).toContainText('Reserved ' + reserved);
  await expect(page(other)).toContainText('Reserved 0');
  release.resolve();
  await expect(other.getByRole('alert')).toContainText('Daily limit');
  await expect(today(other)).toContainText('Reserved 0');
  await expect(today(other)).toContainText('Model requests 1');
  await expect(page(other)).toContainText('Model requests 0');
  expect(calls).toHaveLength(1);
});
