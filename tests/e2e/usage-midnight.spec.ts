import type { Page } from '@playwright/test';
import { expect, test, type Extension } from './extension';
import { addTerm } from './glossary';
import { serial, singleParagraph, translationRequest } from './reading';
import { customModel, openSettings } from './models';
import { selectionArticle, selectionButton, selectionRequest } from './selection';

function background(extension: Extension) {
  return extension.context.serviceWorkers().find(worker => worker.url().includes(extension.id))!;
}

// Change only the clock in this profile's extension service worker.
async function setClock(extension: Extension, local: string) {
  const day = await background(extension).evaluate(local => {
    const time = new Date(local).getTime();
    Date.now = () => time;
    return new Date(Date.now()).getDate();
  }, local);
  expect(day).toBe(Number(local.slice(8, 10)));
}

function today(page: Page) {
  return page.getByRole('region', { name: 'Today', exact: true });
}

test('D35 · settings and reopened panel show the background calendar date and next local reset', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Before midnight.</p>');
  const settings = await openSettings(extension, article);
  await setClock(extension, '2028-12-31T23:59:00');
  await settings.getByRole('link', { name: 'Usage and performance' }).click();
  const panel = await extension.openPopup(article);
  for (const view of [settings, panel]) {
    await expect(today(view)).toContainText('2028-12-31 · Resets 2029-01-01 00:00 local time');
  }
  await panel.close();
  await setClock(extension, '2029-01-01T00:00:00');
  const reopened = await extension.openPopup(article);
  await expect(today(reopened)).toContainText('2029-01-01 · Resets 2029-01-02 00:00 local time');
  expect(extension.requests.filter(method => method.startsWith('POST'))).toEqual([]);
});

test('D35 · an open usage view rolls over at midnight without a storage change', async ({ extension }) => {
  const settings = extension.context.pages()[0]!;
  await settings.goto(`chrome-extension://${extension.id}/options.html#usage`);
  await settings.getByRole('link', { name: 'Preferences' }).click();
  await settings.getByLabel('Interface language').selectOption('zh-CN');
  await setClock(extension, '2028-02-28T23:59:59');
  await settings.getByRole('link', { name: '用量与性能' }).click();
  const summary = settings.getByRole('region', { name: '今日' });
  await expect(summary).toContainText('2028-02-28 · 本机时间 2028-02-29 00:00 重置');
  await setClock(extension, '2028-02-29T00:00:00');
  await expect(summary).toContainText('2028-02-29 · 本机时间 2028-03-01 00:00 重置');
  expect(extension.requests).toEqual([]);
});

function thisPage(panel: Page) {
  return panel.getByRole('region', { name: 'This page', exact: true });
}

function billed(content: string, tokens: number) {
  return Response.json({ usage: { total_tokens: tokens }, choices: [{ message: { content } }] });
}

test('D35 · a late lookup belongs to its send day, a local result to its receipt day', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Solar wind</p><p>Night sky</p>');
  const release = Promise.withResolvers<void>();
  const sent: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const { id, mode, text } = await selectionRequest(request);
    sent.push(text);
    await release.promise;
    return billed(JSON.stringify({ id, mode, text: '太阳风' }), 25);
  });
  await setClock(extension, '2028-06-13T23:59:50');
  await article.locator('p').first().selectText();
  await selectionButton(article).click();
  try {
    await expect.poll(() => sent).toEqual(['Solar wind']);
    await setClock(extension, '2028-06-14T00:00:05');
    const panel = await extension.openPopup(article);
    await expect(today(panel)).toContainText('Reserved 0');
    await expect(thisPage(panel)).toContainText(/Reserved [1-9]/);
    await panel.close();
  } finally {
    release.resolve();
  }
  await expect(article.getByRole('dialog')).toContainText('太阳风');
  const after = await extension.openPopup(article);
  await expect(thisPage(after)).toContainText('25 tokens');
  await expect(thisPage(after)).toContainText('Successful selections 1');
  await expect(thisPage(after)).toContainText('Reserved 0');
  await expect(today(after)).toContainText('Successful selections 0');
  await expect(today(after)).toContainText('Pages 0');
  await expect(today(after)).toContainText('Model requests 0');
  await expect(today(after)).toContainText(/^Today0 tokens/);
  await after.close();
  await article.keyboard.press('Escape');
  const settings = await openSettings(extension, article);
  await settings.getByRole('link', { name: 'Glossary' }).click();
  await addTerm(settings, { source: 'Night sky', translation: '夜空' });
  await article.bringToFront();
  await article.locator('p').nth(1).selectText();
  await selectionButton(article).click();
  await expect(article.getByRole('dialog')).toContainText('夜空');
  const final = await extension.openPopup(article);
  await expect(thisPage(final)).toContainText('Successful selections 2');
  await expect(today(final)).toContainText('Successful selections 1');
  await expect(today(final)).toContainText('Pages 1');
  await expect(today(final)).toContainText('Model requests 0');
  expect(sent).toEqual(['Solar wind']);
});

test('D35 · releases settle on the sending day, retained only until the last old request finishes', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Moonrise.</p>');
  const settings = await openSettings(extension, article);
  const sample = settings.getByRole('button', { name: 'Test translation' });
  const releasePage = Promise.withResolvers<void>();
  const releaseSample = Promise.withResolvers<void>();
  const sent: string[] = [];
  let pageReservation = 0;
  extension.mockModel(customModel.baseUrl, async request => {
    const { messages } = await request.clone().json();
    if (messages[1].content === 'Good morning.') {
      sent.push('sample');
      if (sent.length === 1) return billed('上午好', 11);
      if (sent.length === 2) {
        await releaseSample.promise;
        return billed('早上好', 13);
      }
      return billed('早安', 7);
    }
    const { id, text } = singleParagraph((await translationRequest(request)).paragraphs);
    sent.push(text);
    pageReservation = 2 * Math.ceil(Buffer.byteLength(JSON.stringify(messages)) / 3);
    await releasePage.promise;
    return billed(JSON.stringify({ translations: [{ id, text: '月升' }] }), 37);
  });
  await setClock(extension, '2028-06-13T23:59:50');
  const [oldDay, nextDay] = await settings.evaluate(() => [
    new Date('2028-06-13T00:00:00').getTime(), new Date('2028-06-14T00:00:00').getTime(),
  ]);
  const stored = () => settings.evaluate(async () => JSON.stringify(await chrome.storage.local.get('usage')));
  try {
    await sample.click();
    await expect(settings.getByText('上午好')).toBeVisible();
    await sample.click();
    await expect.poll(() => sent).toEqual(['sample', 'sample']);
    const panel = await extension.openPopup(article);
    await panel.getByRole('button', { name: 'Translate this page' }).click();
    await expect.poll(() => sent).toEqual(['sample', 'sample', 'Moonrise.']);
    await expect(today(panel)).toContainText('11 tokens');
    await panel.close();
    await setClock(extension, '2028-06-14T00:00:05');
    const reopened = await extension.openPopup(article);
    await expect(today(reopened)).toContainText(/^Today0 tokens/);
    await expect(today(reopened)).toContainText('Reserved 0');
    await expect(thisPage(reopened)).toContainText('Reserved ' + pageReservation);
    await reopened.close();
    releaseSample.resolve();
    await expect(settings.getByText('早上好')).toBeVisible();
    await sample.click();
    await expect(settings.getByText('早安')).toBeVisible();
    const storage = await stored();
    expect(storage).toContain(String(oldDay));
    expect(storage).toContain('"unsplit":24');
    expect(storage).toContain('"samples":2');
    expect(storage).toContain(String(nextDay));
    expect(storage).toContain('"unsplit":7');
    expect(storage).not.toMatch(/Moonrise|reader\.test|Good morning|早上好/);
  } finally {
    releaseSample.resolve();
    releasePage.resolve();
  }
  await expect(article.locator('p')).toHaveText('Moonrise.月升');
  const after = await extension.openPopup(article);
  await expect(thisPage(after)).toContainText('37 tokens');
  await expect(thisPage(after)).toContainText('Reserved 0');
  await expect(today(after)).toContainText(/^Today7 tokens/);
  await expect(today(after)).toContainText('Test translations 1');
  await expect(today(after)).toContainText('Model requests 1');
  expect(await stored()).not.toContain(String(oldDay));
  expect(sent).toEqual(['sample', 'sample', 'Moonrise.', 'sample']);
});

// Cross midnight during the browser's final permission reply, after the
// reservation exists. This covers a longer-than-expected dispatch check.
async function crossDuringPermission(extension: Extension, limit = 1) {
  await setClock(extension, '2028-12-31T23:59:58');
  await background(extension).evaluate(dailyTokenLimit => {
    const contains = chrome.permissions.contains.bind(chrome.permissions);
    chrome.permissions.contains = (async (permissions: chrome.permissions.Permissions) => {
      const permitted = await contains(permissions);
      const { usageReservations } = await chrome.storage.session.get<{ usageReservations?: unknown[] }>('usageReservations');
      if (usageReservations?.length) {
        chrome.permissions.contains = contains;
        Date.now = () => new Date('2029-01-01T00:00:02').getTime();
        await chrome.storage.local.set({ dailyTokenLimit });
      }
      return permitted;
    }) as typeof chrome.permissions.contains;
  }, limit);
}

test('D35 · a reservation made before midnight must pass the new day limit at dispatch', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Do not send.</p>');
  const sent: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    sent.push((await request.json()).messages[1].content);
    return billed('Unexpected.', 9);
  });
  await crossDuringPermission(extension);
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await expect(today(panel)).toContainText('2029-01-01 · Resets');
  await expect(panel.getByRole('alert')).toContainText('Daily limit');
  await expect(panel.getByText('1 pending')).toBeVisible();
  for (const scope of [today(panel), thisPage(panel)]) {
    await expect(scope).toContainText('Reserved 0');
    await expect(scope).toContainText('Model requests 0');
  }
  expect(sent).toEqual([]);
});

test('D35 · queued page, lookup and sample use the day the single slot actually opens', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Snow falls.</p>', serial.model);
  const settings = await openSettings(extension, article);
  const next = await extension.context.newPage();
  await next.goto(settings.url());
  const release = Promise.withResolvers<void>();
  const sent: string[] = [];
  extension.mockModel(serial.model.baseUrl, async request => {
    const { messages } = await request.clone().json();
    if (messages[1].content === 'Good morning.') {
      sent.push('sample');
      if (sent.length === 1) {
        await release.promise;
        return billed('昨日', 500);
      }
      return billed('今日', 12);
    }
    if (JSON.parse(messages[1].content).paragraphs) {
      const { id, text } = singleParagraph((await translationRequest(request)).paragraphs);
      sent.push('page ' + text);
      return billed(JSON.stringify({ translations: [{ id, text: '下雪了。' }] }), 150);
    }
    const { id, mode, text } = await selectionRequest(request);
    sent.push('lookup ' + text);
    return billed(JSON.stringify({ id, mode, text: '飘雪。' }), 25);
  });
  await setClock(extension, '2028-06-13T23:59:50');
  try {
    await settings.getByRole('button', { name: 'Test translation' }).click();
    await expect.poll(() => sent).toEqual(['sample']);
    await next.getByRole('button', { name: 'Test translation' }).click();
    await expect(next.getByText('Waiting for a translation slot…')).toBeVisible();
    const panel = await extension.openPopup(article);
    await panel.getByRole('button', { name: 'Translate this page' }).click();
    await expect(panel.getByText('1 pending')).toBeVisible();
    await panel.close();
    await article.locator('p').selectText();
    await selectionButton(article).click();
    await expect(article.getByText('Waiting for a translation slot…')).toBeVisible();
    await setClock(extension, '2028-06-14T00:00:02');
    expect(sent).toEqual(['sample']);
  } finally {
    release.resolve();
  }
  await expect(settings.getByText('昨日')).toBeVisible();
  await expect(next.getByText('今日', { exact: true })).toBeVisible();
  await expect(article.getByRole('dialog')).toContainText('飘雪。');
  await expect(article.locator('p')).toHaveText('Snow falls.下雪了。');
  const final = await extension.openPopup(article);
  await expect(today(final)).toContainText('187 tokens');
  await expect(today(final)).toContainText('Model requests 3');
  await expect(today(final)).toContainText('Successful selections 1');
  await expect(today(final)).toContainText('Pages 1');
  await expect(today(final)).toContainText('Test translations 1');
  await expect(thisPage(final)).toContainText('175 tokens');
  await expect(thisPage(final)).toContainText('Model requests 2');
  expect(sent.sort()).toEqual(['lookup Snow falls.', 'page Snow falls.', 'sample', 'sample']);
});

test('D35/D36 · a daily pause survives midnight and resume checks page usage and edited text', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Original.</p>');
  const settings = await openSettings(extension, article);
  await settings.getByRole('link', { name: 'Usage and performance' }).click();
  await settings.getByLabel('Tokens per day').fill('1000');
  await settings.getByRole('button', { name: 'Save token limits' }).click();
  await expect(settings.getByText('Token limits saved')).toBeVisible();
  const sent: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const { id, text } = singleParagraph((await translationRequest(request)).paragraphs);
    sent.push(text);
    return billed(JSON.stringify({ translations: [{ id, text: '译 ' + text }] }), sent.length === 1 ? 1000 : 50);
  });
  await setClock(extension, '2028-06-13T23:58:00');
  const initial = await extension.openPopup(article);
  await initial.getByRole('button', { name: 'Translate this page' }).click();
  await expect(initial.getByText('1 completed')).toBeVisible();
  await article.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<p id="draft">Draft.</p>'));
  await expect(initial.getByRole('alert')).toContainText('Daily limit');
  await initial.close();
  await setClock(extension, '2028-06-14T00:00:01');
  const next = await extension.openPopup(article);
  await expect(today(next)).toContainText('Available 1000');
  await expect(thisPage(next)).toContainText('1000 tokens');
  await expect(next.getByRole('heading', { name: 'Paused' })).toBeVisible();
  await expect(next.getByText('1 pending')).toBeVisible();
  await next.close();
  await settings.bringToFront();
  await settings.getByLabel('Tokens per page').fill('1000');
  await settings.getByRole('button', { name: 'Save token limits' }).click();
  await expect(settings.getByText('Token limits saved')).toBeVisible();
  await article.locator('#draft').evaluate(node => { node.textContent = 'Edited.'; });
  const resume = await extension.openPopup(article);
  await expect(resume.getByText('1 skipped')).toBeVisible();
  await expect(resume.getByText('1 pending')).toBeVisible();
  expect(sent).toEqual(['Original.']);
  await resume.getByRole('button', { name: 'Resume' }).click();
  await expect(resume.getByRole('alert')).toContainText('Page limit');
  await resume.close();
  await settings.bringToFront();
  await settings.getByLabel('Limit each page').uncheck();
  await settings.getByRole('button', { name: 'Save token limits' }).click();
  await expect(settings.getByText('Token limits saved')).toBeVisible();
  const final = await extension.openPopup(article);
  await expect(final.getByText('1 pending')).toBeVisible();
  expect(sent).toEqual(['Original.']);
  await final.getByRole('button', { name: 'Resume' }).click();
  await expect(final.getByText('2 completed')).toBeVisible();
  await expect(today(final)).toContainText(/^Today50 tokens/);
  await expect(thisPage(final)).toContainText('1050 tokens');
  await expect(article.locator('p')).toHaveText(['Original.译 Original.', 'Edited.译 Edited.']);
  expect(sent).toEqual(['Original.', 'Edited.']);
});

test.describe('D35/D38 · recovered daily totals', () => {
  test.use({ loadAtStartup: true });

  test('first dispatch after the worker sleeps uses the new day and survives browser restart', async ({ extension }) => {
    const article = await selectionArticle(extension, '<p>Spring morning.</p>');
    const settings = await openSettings(extension, article);
    const sent: string[] = [];
    extension.mockModel(customModel.baseUrl, async request => {
      sent.push((await request.json()).messages[1].content);
      return sent.length === 1 ? billed('旧日', 200000) : billed('新日', 17);
    });
    // This worker runs on an earlier date. Its replacement will see the real
    // local calendar without any change to the system clock.
    await setClock(extension, '2020-01-01T23:59:30');
    const sample = settings.getByRole('button', { name: 'Test translation' });
    await sample.click();
    await expect(settings.getByText('旧日')).toBeVisible();
    await sample.click();
    await expect(settings.getByRole('alert')).toContainText('Daily limit');
    expect(sent).toEqual(['Good morning.']);
    const browser = await extension.context.browser()!.newBrowserCDPSession();
    try {
      const url = background(extension).url();
      const workers = async () => (await browser.send('Target.getTargets')).targetInfos
        .filter(item => item.type === 'service_worker' && item.url === url);
      const [worker] = await workers();
      await browser.send('Target.closeTarget', { targetId: worker!.targetId });
      await expect.poll(workers).toEqual([]);
    } finally {
      await browser.detach();
    }
    await sample.click();
    await expect(settings.getByText('新日')).toBeVisible();
    await settings.getByRole('link', { name: 'Usage and performance' }).click();
    const expected = await settings.evaluate(() => {
      const date = new Date();
      const format = new Intl.DateTimeFormat('sv-SE');
      const now = format.format(date);
      date.setDate(date.getDate() + 1);
      return now + ' · Resets ' + format.format(date) + ' 00:00 local time';
    });
    await expect(today(settings)).toContainText(expected);
    await expect(today(settings)).toContainText('17 tokens');
    await extension.restart();
    const reopened = await extension.context.newPage();
    await reopened.goto(`chrome-extension://${extension.id}/options.html#usage`);
    await expect(today(reopened)).toContainText(expected);
    await expect(today(reopened)).toContainText('17 tokens');
    await expect(today(reopened)).toContainText('Test translations 1');
    expect(sent).toEqual(['Good morning.', 'Good morning.']);
  });
});

test('D32/D35 · a past-day response cannot charge or overwrite another article', async ({ extension }) => {
  const article = await selectionArticle(extension, '<p>Old article.</p>');
  const sent: string[] = [];
  const release = Promise.withResolvers<void>();
  extension.mockModel(customModel.baseUrl, async request => {
    const { id, text } = singleParagraph((await translationRequest(request)).paragraphs);
    sent.push(text);
    await release.promise;
    return billed(JSON.stringify({ translations: [{ id, text: '昨日' }] }), 409);
  });
  await setClock(extension, '2028-06-13T23:59:59');
  const panel = await extension.openPopup(article);
  try {
    await panel.getByRole('button', { name: 'Translate this page' }).click();
    await expect.poll(() => sent).toEqual(['Old article.']);
    await setClock(extension, '2028-06-14T00:00:05');
    await article.evaluate(() => {
      history.pushState({}, '', '/another');
      document.querySelector('p')!.textContent = 'New article.';
    });
    await expect(thisPage(panel)).toContainText('Reserved 0');
  } finally {
    release.resolve();
  }
  await panel.close();
  const current = await extension.openPopup(article);
  await expect(today(current)).toContainText('2028-06-14 · Resets');
  await expect(today(current)).toContainText(/^Today0 tokens/);
  await expect(today(current)).toContainText('Model requests 0');
  await expect(thisPage(current)).toContainText(/^This page0 tokens/);
  await expect(thisPage(current)).toContainText('Model requests 0');
  await expect(article.locator('p')).toHaveText('New article.');
  expect(sent).toEqual(['Old article.']);
});

for (const operation of ['sample', 'lookup'] as const) {
  test(`D35 · the ${operation} can cross midnight during permission checks without double dispatch`, async ({ extension }) => {
    const article = await selectionArticle(extension, '<p>Sunrise</p>');
    const settings = await openSettings(extension, article);
    const sent: string[] = [];
    extension.mockModel(customModel.baseUrl, async request => {
      if (operation === 'sample') {
        sent.push((await request.json()).messages[1].content);
        return billed('早上好', 18);
      }
      const { id, mode, text } = await selectionRequest(request);
      sent.push(text);
      return billed(JSON.stringify({ id, mode, text: '日出' }), 18);
    });
    await crossDuringPermission(extension, 10000);
    if (operation === 'sample') {
      await settings.getByRole('button', { name: 'Test translation' }).click();
      await expect(settings.getByText('早上好')).toBeVisible();
    } else {
      await article.bringToFront();
      await article.locator('p').selectText();
      await selectionButton(article).click();
      await expect(article.getByRole('dialog')).toContainText('日出');
    }
    const panel = await extension.openPopup(article);
    await expect(today(panel)).toContainText('2029-01-01 · Resets');
    await expect(today(panel)).toContainText('18 tokens');
    await expect(today(panel)).toContainText('Model requests 1');
    await expect(today(panel)).toContainText('Reserved 0');
    await expect(today(panel)).toContainText(operation === 'sample' ? 'Test translations 1' : 'Successful selections 1');
    await expect(thisPage(panel)).toContainText(operation === 'sample' ? /^This page0 tokens/ : /^This page18 tokens/);
    expect(sent).toEqual([operation === 'sample' ? 'Good morning.' : 'Sunrise']);
  });
}

test('D34/D35 · a temporary daily reservation stops blocking other batches at midnight', async ({ extension }) => {
  const article = await selectionArticle(extension,
    '<article><p>First chapter.</p></article><article><p>Second chapter.</p></article>');
  const settings = await openSettings(extension, article);
  await settings.getByRole('link', { name: 'Usage and performance' }).click();
  await settings.getByLabel('Tokens per day').fill('1000');
  await settings.getByRole('button', { name: 'Save token limits' }).click();
  await expect(settings.getByText('Token limits saved')).toBeVisible();
  const release = Promise.withResolvers<void>();
  const sent: string[] = [];
  let reservation = 0;
  extension.mockModel(customModel.baseUrl, async request => {
    const { id, text } = singleParagraph((await translationRequest(request)).paragraphs);
    sent.push(text);
    const first = sent.length === 1;
    if (first) {
      reservation = 2 * Math.ceil(Buffer.byteLength(JSON.stringify((await request.json()).messages)) / 3);
      await release.promise;
    }
    return billed(JSON.stringify({ translations: [{ id, text: '译 ' + text }] }), first ? 700 : 75);
  });
  await setClock(extension, '2028-12-31T23:59:59');
  const panel = await extension.openPopup(article);
  try {
    await panel.getByRole('button', { name: 'Translate this page' }).click();
    await expect(panel.getByRole('heading', { name: 'Waiting for token settlement' })).toBeVisible();
    await expect.poll(() => sent).toEqual(['First chapter.']);
    expect(reservation).toBeGreaterThan(500);
    await setClock(extension, '2029-01-01T00:00:00');
    await expect(today(panel)).toContainText('2029-01-01 · Resets');
    await expect.poll(() => sent).toEqual(['First chapter.', 'Second chapter.']);
    await expect(today(panel)).toContainText('75 tokens');
    await expect(today(panel)).toContainText('Reserved 0');
    await expect(thisPage(panel)).toContainText('Reserved ' + reservation);
  } finally {
    release.resolve();
  }
  await expect(panel.getByText('2 completed')).toBeVisible();
  await expect(thisPage(panel)).toContainText('775 tokens');
  await expect(thisPage(panel)).toContainText('Reserved 0');
  await expect(today(panel)).toContainText(/^Today75 tokens/);
  await expect(article.locator('article p')).toHaveText([
    'First chapter.译 First chapter.', 'Second chapter.译 Second chapter.',
  ]);
});
