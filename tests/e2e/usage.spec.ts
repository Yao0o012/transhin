import type { Page } from '@playwright/test';
import { allowIncognito, expect, test } from './extension';
import { customModel, notes, openSettings, saveModel } from './models';
import { allowModel } from './selection';
import { openArticle, translationRequest } from './reading';

function tokens(page: Page, name: 'This page' | 'Today') {
  return page.getByRole('region', { name, exact: true });
}

test('D01 · new profiles show zero usage in both views without contacting a model', async ({ extension }) => {
  const article = extension.context.pages()[0]!;
  const url = 'https://reader.test/start';
  await article.route(url, route => route.fulfill({ contentType: 'text/html', body: '<p>Starting out.</p>' }));
  await article.goto(url);
  const panel = await extension.openPopup(article);
  for (const name of ['This page', 'Today'] as const) {
    await expect(tokens(panel, name)).toContainText('0 tokens');
  }
  const [settings] = await Promise.all([
    extension.context.waitForEvent('page'),
    panel.getByRole('button', { name: 'Set up a model' }).click(),
  ]);
  await settings.getByRole('link', { name: 'Usage and performance' }).click();
  await expect(tokens(settings, 'Today')).toContainText('0 tokens');
  await expect(tokens(settings, 'This page')).toHaveCount(0);
  expect(extension.requests).toEqual(['GET ' + url]);
});

test('D28 · three paragraphs count as one report on this page and today, across panel reopen', async ({ extension }) => {
  const source = ['The ship sails.', 'A wave rises.', 'The wind calms.'];
  const article = await openArticle(extension, source.map(text => `<p>${text}</p>`).join(''));
  const received: string[][] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const { paragraphs } = await translationRequest(request);
    received.push(paragraphs.map(p => p.text));
    const translations = paragraphs.map(({ id }, i) => ({ id, text: 'Response marker ' + i }));
    return Response.json({
      usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150, prompt_tokens_details: { cached_tokens: 60 } },
      choices: [{ message: { content: JSON.stringify({ translations }) } }],
    });
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(panel.getByText('3 completed')).toBeVisible();
  const check = async (page: Page, name: 'This page' | 'Today') => {
    await expect(tokens(page, name)).toContainText('150 tokens');
    await expect(tokens(page, name)).toContainText('Input 120');
    await expect(tokens(page, name)).toContainText('Output 30');
  };
  for (const name of ['This page', 'Today'] as const) await check(panel, name);
  await panel.close();
  const reopened = await extension.openPopup(article);
  for (const name of ['This page', 'Today'] as const) await check(reopened, name);
  await reopened.close();
  const settings = await extension.context.newPage();
  await settings.goto('chrome-extension://' + extension.id + '/options.html#usage');
  await check(settings, 'Today');
  await expect(settings.getByText(/Service-reported usage/)).toBeVisible();
  await expect(settings.getByText(/requests can still be billed/i)).toBeVisible();
  expect(received).toEqual([source]);
  const data = await settings.evaluate(() => chrome.storage.local.get());
  expect(JSON.stringify(data)).not.toMatch(/reader\.test|private-token|The ship sails|Response marker/);
});

test('D30 · rejected replies retain reported totals, showing a missing split separately', async ({ extension }) => {
  const article = await openArticle(extension, '<p>A single paragraph.</p>');
  const reports = [
    { total_tokens: 50 },
    { total_tokens: 50, prompt_tokens: 40 },
    { prompt_tokens: 40, completion_tokens: 10 },
  ];
  let attempts = 0;
  extension.mockModel(customModel.baseUrl, async request => {
    await translationRequest(request);
    const content = ['malformed', '{"translations":[]}', ''][attempts];
    return Response.json({ usage: reports[attempts++], choices: [{ message: { content } }] });
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  for (const name of ['This page', 'Today'] as const) {
    await expect(tokens(panel, name)).toContainText('50 tokens');
    await expect(tokens(panel, name)).toContainText('Unsplit 50');
    await expect(tokens(panel, name)).not.toContainText(/Input 0|Output 0/);
    await expect(tokens(panel, name)).toContainText('Model requests 1');
    await expect(tokens(panel, name)).toContainText('Reserved 0');
  }
  await panel.close();
  for (let i = 1; i <= 2; i++) {
    const retry = article.getByRole('button', { name: 'Retry' });
    await retry.click();
    await expect.poll(() => attempts).toBe(i + 1);
    await expect(retry).toBeVisible();
    const next = await extension.openPopup(article);
    for (const name of ['This page', 'Today'] as const) {
      await expect(tokens(next, name)).toContainText(i === 1 ? '100 tokens' : '150 tokens');
      await expect(tokens(next, name)).toContainText(i === 1 ? 'Input 40' : 'Input 80');
      await expect(tokens(next, name)).toContainText(i === 1 ? 'Output 10' : 'Output 20');
      await expect(tokens(next, name)).toContainText('Unsplit 50');
      await expect(tokens(next, name)).toContainText('Model requests ' + (i + 1));
      await expect(tokens(next, name)).toContainText('Reserved 0');
    }
    await next.close();
  }
  await expect(article.locator('p')).not.toContainText(/malformed|translations/);
  expect(attempts).toBe(3);
});

async function billed(request: Request, input: number) {
  const { paragraphs } = await translationRequest(request);
  const translations = paragraphs.map(({ id }) => ({ id, text: '译文' }));
  return Response.json({
    usage: { prompt_tokens: input, completion_tokens: 4 },
    choices: [{ message: { content: JSON.stringify({ translations }) } }],
  });
}

test('D32 · restoring, changing models and jumping to anchors keep usage, leaving an article clears only its page total', async ({ extension }) => {
  const article = await openArticle(extension, '<p id="notes">Initial article.</p>');
  const settings = await openSettings(extension, article);
  await settings.getByRole('button', { name: 'Add model' }).click();
  await saveModel(settings, notes);
  extension.mockModel(customModel.baseUrl, request => billed(request, 16));
  extension.mockModel(notes.baseUrl, request => billed(request, 26));
  const panel = await extension.openPopup(article);
  const start = panel.getByRole('button', { name: 'Translate this page' });
  await start.click();
  await extension.answerPermission(true);
  await expect(tokens(panel, 'This page')).toContainText('20 tokens');
  await panel.getByRole('button', { name: 'Restore original' }).click();
  await article.evaluate(() => { location.hash = 'notes'; });
  await panel.getByRole('combobox', { name: 'Model', exact: true }).selectOption({ label: notes.name });
  await start.click();
  await extension.answerPermission(true);
  await expect(tokens(panel, 'This page')).toContainText('50 tokens');
  await panel.getByRole('button', { name: 'Restore original' }).click();
  await expect(start).toBeEnabled();
  await article.evaluate(() => {
    history.pushState(null, '', '#/next');
    document.querySelector('p')!.textContent = 'Another article.';
  });
  await expect(tokens(panel, 'This page')).toContainText(/^This page0 tokens/);
  await expect(tokens(panel, 'Today')).toContainText('50 tokens');
  await panel.close();
  const next = await extension.openPopup(article);
  await next.getByRole('button', { name: 'Translate this page' }).click();
  await expect(tokens(next, 'This page')).toContainText('30 tokens');
  await next.close();
  await article.reload();
  const fresh = await extension.openPopup(article);
  await expect(tokens(fresh, 'This page')).toContainText(/^This page0 tokens/);
  await expect(tokens(fresh, 'Today')).toContainText('80 tokens');
  await fresh.close();
  const retained = await settings.evaluate(() => chrome.storage.session.get());
  expect(Object.keys(retained).filter(key => key.startsWith('usage:'))).toEqual([]);
});

test.describe('D38 · reported usage across windows and restarts', () => {
  test.use({ loadAtStartup: true });

  test('two regular windows share today’s total, Incognito stays separate, only regular daily totals persist', async ({ extension }) => {
    await allowIncognito(extension);
    const settings = await extension.context.newPage();
    const options = 'chrome-extension://' + extension.id + '/options.html';
    await settings.goto(options);
    await saveModel(settings);
    await allowModel(extension, settings);
    await settings.getByRole('link', { name: 'Usage and performance' }).click();
    const received: string[] = [];
    extension.mockModel('https://reader.test', request => {
      const label = new URL(request.url).pathname.slice(1);
      return new Response(`<p>Article for ${label}.</p>`, { headers: { 'Content-Type': 'text/html' } });
    });
    extension.mockModel(customModel.baseUrl, async request => {
      const { paragraphs } = await translationRequest(request);
      received.push(paragraphs[0]!.text);
      return billed(request, [11, 23, 500][received.length - 1]!);
    });
    let previous: { tabId: number; documentId: string } | undefined;
    for (const [label, page, today] of [['First', 15, 15], ['Second', 27, 42], ['Private', 504, 504]] as const) {
      const url = 'https://reader.test/' + label;
      const incognito = label === 'Private';
      const window = await settings.evaluate(({ url, incognito }) => chrome.windows.create({ url, incognito }), { url, incognito });
      expect(window?.incognito).toBe(incognito);
      const current = () => extension.context.pages().find(item => item.url() === url);
      await expect.poll(() => !!current()).toBe(true);
      const article = current()!;
      await expect(article.locator('p')).toContainText(label);
      const panel = await extension.openPopup(article);
      await expect(tokens(panel, 'This page')).toContainText(/^This page0 tokens/);
      await panel.getByRole('button', { name: 'Translate this page' }).click();
      await expect(tokens(panel, 'This page')).toContainText(`${page} tokens`);
      await expect(tokens(panel, 'Today')).toContainText(`${today} tokens`);
      await expect(tokens(settings, 'Today')).toContainText((incognito ? 42 : today) + ' tokens');
      if (previous) {
        const leak = await panel.evaluate(async address => {
          const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
          const [frame] = await chrome.scripting.executeScript({
            target: { tabId: active!.id! },
            args: [address],
            func: async address => {
              const message = await chrome.runtime.sendMessage({ type: 'usage.read', address });
              const storage = await Promise.all([chrome.storage.local, chrome.storage.session].map(async area => {
                try { return !!(await area.get('usage')).usage; } catch { return false; }
              }));
              return !!message || storage.some(Boolean);
            },
          });
          const message = { type: 'usage.read', address };
          return {
            reader: frame?.result,
            missingWindow: !!(await chrome.runtime.sendMessage(message)),
            panel: !!(await chrome.runtime.sendMessage({ ...message, windowId: active!.windowId })),
          };
        }, previous);
        expect(leak).toEqual({ reader: false, missingWindow: false, panel: false });
      }
      previous = await panel.evaluate(async () => {
        const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
        const tabId = active!.id!;
        const [frame] = await chrome.scripting.executeScript({ target: { tabId }, func: () => true });
        return { tabId, documentId: frame!.documentId };
      });
      await panel.close();
    }
    const local = await settings.evaluate(() => chrome.storage.local.get());
    expect(JSON.stringify(local)).not.toMatch(/Article for|reader\.test|译文|Private/);
    await extension.restart();
    const reopened = await extension.context.newPage();
    await reopened.goto(options + '#usage');
    await expect(tokens(reopened, 'Today')).toContainText('42 tokens');
    await expect(tokens(reopened, 'Today')).toContainText('Input 34');
    await expect(tokens(reopened, 'Today')).toContainText('Output 8');
    expect(received).toEqual(['Article for First.', 'Article for Second.', 'Article for Private.']);
  });
});

test('D32 · a reported reply counts today even when its page changes before delivery', async ({ extension }) => {
  const article = await openArticle(extension, '<p>Former article.</p>');
  const settings = await openSettings(extension, article);
  await settings.getByRole('link', { name: 'Usage and performance' }).click();
  const otherURL = 'https://other.test/open';
  extension.mockModel(otherURL, () => new Response('<p>Other window.</p>', { headers: { 'Content-Type': 'text/html' } }));
  await settings.evaluate(url => chrome.windows.create({ url }), otherURL);
  const other = () => extension.context.pages().find(item => item.url() === otherURL);
  await expect.poll(() => !!other()).toBe(true);
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  extension.mockModel(customModel.baseUrl, async request => {
    started.resolve();
    await release.promise;
    return billed(request, 29);
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await started.promise;
  await panel.close();
  // A modal dialog holds delivery in this renderer while the worker reads the
  // service response. Navigation commits in the same turn as dismissal.
  const opened = article.waitForEvent('dialog');
  const move = article.evaluate(() => {
    alert('Next chapter');
    history.pushState({}, '', '/new');
    document.querySelector('p')!.textContent = 'New article.';
  });
  const dialog = await opened;
  try {
    release.resolve();
    await expect(tokens(settings, 'Today')).toContainText('33 tokens');
    const observer = await extension.openPopup(other()!);
    await expect(tokens(observer, 'Today')).toContainText('33 tokens');
    await observer.close();
  } finally {
    await dialog.dismiss();
    await move;
  }
  await other()!.close();
  const current = await extension.openPopup(article);
  await expect(tokens(current, 'This page')).toContainText(/^This page0 tokens/);
  await expect(tokens(current, 'Today')).toContainText('33 tokens');
  await expect(article.locator('p')).toHaveText('New article.');
});
