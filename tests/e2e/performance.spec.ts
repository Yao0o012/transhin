import { setTimeout as delay } from 'node:timers/promises';
import type { Page } from '@playwright/test';
import { expect, test, type Extension } from './extension';
import { cacheEntries } from './cache';
import { customModel } from './models';
import { translationRequest, type Paragraph } from './reading';
import { selectionArticle } from './selection';

const first = Array.from({ length: 10 }, (_, index) => passage('A', index));
const rest = [...'BCDEFGHI'].map(letter => [0, 1, 2].map(index => passage(letter, index)));
const sections = [first, ...rest, rest[1]!];

function passage(section: string, index: number) {
  return `Section ${section} paragraph ${index}. At sunrise we checked the water levels at the northern edge of the reservoir.`;
}

function articleHtml(sections: string[][]) {
  return `<style>
      body { margin: 0; overflow-anchor: none }
      section { height: 800px; padding-top: 20px; box-sizing: border-box }
      p { margin: 0; height: 72px; font: 14px/20px sans-serif }
    </style>`
    + sections.map(items => '<section>' + items.map(text => `<p>${text}</p>`).join('') + '</section>').join('');
}

function model(extension: Extension, reportUsage = true) {
  const batches: Paragraph[][] = [];
  const metrics = { peak: 0, input: 0, output: 0, estimatedInput: 0, estimatedOutput: 0 };
  let active = 0;
  extension.mockModel(customModel.baseUrl, async request => {
    metrics.peak = Math.max(metrics.peak, ++active);
    request.signal.addEventListener('abort', () => { active--; });
    const { paragraphs } = await translationRequest(request);
    batches.push(paragraphs);
    const body = await request.json();
    expect(body.model).toBe(customModel.modelId);
    const translations = paragraphs.map(({ id, text }) => ({ id, text: '译' + text })).reverse();
    const content = JSON.stringify({ translations });
    metrics.estimatedInput += Math.ceil(Buffer.byteLength(JSON.stringify(body.messages)) / 3);
    metrics.estimatedOutput += Math.ceil(Buffer.byteLength(content) / 3);
    const usage = reportUsage ? { prompt_tokens: 120, completion_tokens: 30 } : undefined;
    metrics.input += usage?.prompt_tokens ?? 0;
    metrics.output += usage?.completion_tokens ?? 0;
    await delay(150);
    return Response.json({ usage, choices: [{ message: { content } }] });
  });
  return { batches, metrics };
}

async function observe(article: Page) {
  return article.evaluateHandle(() => {
    const times = { first: 0, screen: 0, full: 0 };
    const paragraphs = document.querySelectorAll('p');
    const observer = new MutationObserver(() => {
      const outputs = [...document.querySelectorAll<HTMLElement>('p > span[data-transhin]')];
      if (!times.screen) {
        const visible = outputs.filter(node => {
          const rect = node.getBoundingClientRect();
          return node.checkVisibility() && rect.top >= 0 && rect.bottom <= innerHeight;
        });
        if (!times.first && visible.length) times.first = Date.now();
        if (visible.length === 10) {
          times.screen = Date.now();
          document.querySelectorAll('section')[6]!.scrollIntoView();
        }
      }
      if (outputs.length === paragraphs.length) {
        times.full = Date.now();
        observer.disconnect();
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return times;
  });
}

const phases = ['cold', 'reread', 'changed', 'disabled'] as const;
type Phase = typeof phases[number];

// Concurrent connections can reach the model in a different order. Check
// priority at browser dispatch, matching every received batch including IDs.
function observeDispatch(extension: Extension) {
  const sent: Paragraph[][] = [];
  extension.context.on('request', request => {
    if (request.method() === 'POST' && request.url() === customModel.baseUrl + '/chat/completions') {
      sent.push(JSON.parse(request.postDataJSON().messages[1].content).paragraphs);
    }
  });
  return (received: Paragraph[][]) => {
    const dispatched = sent.splice(0);
    const byId = new Map(received.map(batch => [batch[0]!.id, batch]));
    expect(byId.size).toBe(received.length);
    expect(dispatched).toHaveLength(received.length);
    expect(new Set(dispatched.map(batch => batch[0]!.id)).size).toBe(dispatched.length);
    expect(dispatched.map(batch => byId.get(batch[0]!.id))).toEqual(dispatched);
    return dispatched;
  };
}

function checkDispatch(batches: Paragraph[][], baseline: boolean, phase: Phase, source: string[][]) {
  const opening = baseline ? [first.slice(0, 3), first.slice(3, 6), first.slice(6, 9), first.slice(9)] : [first];
  // After jumping to G, H and I are ahead, then F and E are nearer than the repeated C.
  const order = baseline ? [6, 7, 8, 5, 4, 9, 3, 1] : [1, 2, 6, 7, 8, 5, 4, 3];
  const expected = !baseline && phase === 'reread' ? []
    : !baseline && phase === 'changed' ? [source[1]!]
    : [...opening, ...order.map(index => source[index]!)];
  expect(batches.map(batch => batch.map(item => item.text))).toEqual(expected);
  expect(batches.map(batch => batch.map(item => item.group ?? 1))).toEqual(expected.map(batch =>
    batch.length === 10 ? [1, 1, 1, 2, 2, 2, 3, 3, 3, 4] : batch.map(() => 1)));
}

// The baseline stays in its own temporary profile. Do not restart that fixture,
// which would replace its unpacked files with the candidate as part of an upgrade.
const previous = process.env.TRANSHIN_UPGRADE_FROM_V030;
for (const build of previous ? [previous, ''] : ['']) {
  test.describe(build ? 'baseline' : 'candidate', () => {
    test.use({ upgradeFrom: build, loadAtStartup: true });

    test('D05/D14/D16/D19 · compare cold, reread, revised and uncached long articles', async ({ extension }, info) => {
      test.setTimeout(60000);
      expect(first.map(text => text.length)).toEqual(Array(10).fill(100));
      const article = await selectionArticle(extension, articleHtml(sections));
      await article.setViewportSize({ width: 1200, height: 800 });
      const readDispatches = observeDispatch(extension);
      for (const phase of phases) {
        if (phase !== 'cold') await article.goto('https://reader.test/' + phase);
        if (!build && phase === 'disabled') {
          const settings = await extension.context.newPage();
          await settings.goto('chrome-extension://' + extension.id + '/options.html#usage');
          const cache = settings.getByRole('checkbox', { name: 'Local translation cache' });
          await expect(cache).toBeChecked();
          await cache.uncheck();
          await expect(settings.getByText('Cache turned off.')).toBeVisible();
          await settings.close();
        }
        const source = structuredClone(sections);
        if (phase === 'changed') {
          source[1]![1] = passage('B', 1).replace('northern', 'southern');
          await article.locator('section').nth(1).locator('p').nth(1).evaluate((node, text) => {
            node.textContent = text;
          }, source[1]![1]!);
        }
        const { batches, metrics } = model(extension);
        const panel = await extension.openPopup(article);
        const version = await panel.evaluate(() => chrome.runtime.getManifest().version);
        expect(version).toBe(build ? '0.3.0' : '0.4.0');
        const clock = await observe(article);
        const start = await panel.evaluateHandle(() => {
          const click = { at: 0 };
          document.addEventListener('click', () => { click.at = Date.now(); }, { capture: true, once: true });
          return click;
        });
        await panel.getByRole('button', { name: 'Translate this page' }).click();
        await expect(article.locator('p')).toHaveText(source.flat().map(text => text + '译' + text), { timeout: 12000 });
        await expect(panel.getByText('37 completed')).toBeVisible();
        const { at } = await start.jsonValue();
        const times = await clock.jsonValue();
        expect(at).toBeGreaterThan(0);
        expect(times.first).toBeGreaterThan(at);
        expect(times.screen).toBeGreaterThanOrEqual(times.first);
        expect(times.full).toBeGreaterThanOrEqual(times.screen);
        expect(await article.evaluate(() => scrollY)).toBe(4800);
        checkDispatch(readDispatches(batches), !!build, phase, source);
        expect(metrics.peak).toBe(build ? 1 : { cold: 3, reread: 0, changed: 1, disabled: 3 }[phase]);
        if (!build) {
          const page = panel.getByRole('region', { name: 'This page', exact: true });
          const hits = { cold: 0, reread: 34, changed: 31, disabled: 0 }[phase];
          await expect(page).toContainText(`Paragraphs 37 · Model requests ${batches.length} ·`);
          await expect(page).toContainText(phase === 'disabled' ? 'No cache queries' : `Cache hits ${hits} · Queries 34`);
          await expect(page.getByText(`${metrics.input + metrics.output} tokens`, { exact: true })).toBeVisible();
          await expect(page).toContainText('Reserved 0 · Limit 50000 ·');
          await expect(panel.getByRole('region', { name: 'Today', exact: true })).toContainText('Reserved 0 · Limit 200000 ·');
          if (batches.length) await expect(page).toContainText(`Input ${metrics.input} · Output ${metrics.output}`);
          await expect.poll(async () => (await cacheEntries(panel)).length).toBe(phase === 'cold' || phase === 'reread' ? 34 : 37);
        }
        if (previous) console.log(JSON.stringify({
          version, browser: extension.context.browser()!.version(), run: info.repeatEachIndex + 1, phase,
          requests: batches.length, sent: batches.flat().length, ...metrics,
          first: times.first - at, screen: times.screen - at, full: times.full - at,
        }));
        if (phase === 'disabled') {
          // Keep the current task alive. A changed paragraph is now independent of its completed neighbours.
          const rewrite = model(extension, false);
          const revised = passage('G', 1).replace('sunrise', 'midnight');
          source[6]![1] = revised;
          const middle = article.locator('section').nth(6).locator('p').nth(1);
          const elapsed = await middle.evaluate((node, text) => new Promise<number>(resolve => {
            const since = Date.now();
            const observer = new MutationObserver(() => {
              if (node.textContent === text + '译' + text) {
                observer.disconnect();
                resolve(Date.now() - since);
              }
            });
            observer.observe(node, { childList: true, subtree: true });
            node.textContent = text;
          }), revised);
          await expect(article.locator('p')).toHaveText(source.flat().map(text => text + '译' + text));
          expect(readDispatches(rewrite.batches).map(items => items.map(item => item.text))).toEqual([[revised]]);
          expect(rewrite.metrics.peak).toBe(1);
          if (previous) console.log(JSON.stringify({
            version, run: info.repeatEachIndex + 1, phase: 'dynamic',
            requests: rewrite.batches.length, sent: rewrite.batches.flat().length, ...rewrite.metrics, elapsed,
          }));
          const { estimatedInput, estimatedOutput } = rewrite.metrics;
          if (!build) {
            const page = panel.getByRole('region', { name: 'This page', exact: true });
            await expect(page).toContainText('Paragraphs 38 · Model requests 10 ·');
            await expect(page).toContainText('No cache queries');
            await expect(cacheEntries(panel)).resolves.toHaveLength(37);
            await expect(page).toContainText(`Input ${metrics.input + estimatedInput} (${estimatedInput} estimated)`);
            await expect(page).toContainText(`Output ${metrics.output + estimatedOutput} (${estimatedOutput} estimated)`);
          }
        }
        await panel.getByRole('button', { name: 'Restore original' }).click();
        await expect(article.locator('p')).toHaveText(source.flat());
        await panel.close();
      }
    });
  });
}
