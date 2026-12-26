import { expect, test } from './extension';
import { customModel, saveModel } from './models';
import { completion, singleParagraph, translated, translationRequest } from './reading';
import { allowModel } from './selection';

for (const action of ['Cancel', 'Restore original', 'shortcut', 'change article', 'Retranslate']) {
  test(`D27 · ${action} stops queued work, concurrent transfers and a sleeping retry together`, async ({ extension }) => {
    const texts = ['Keep.', 'Back off.', 'Busy.', 'Also busy.', 'Queued.'];
    const settings = extension.context.pages()[0]!;
    await settings.goto('chrome-extension://' + extension.id + '/options.html');
    await saveModel(settings);
    await allowModel(extension, settings);
    const url = 'https://reader.test/dispatch';
    const html = texts.map(text => '<article><p>' + text + '</p></article>').join('')
      + '<input aria-label="Draft"><button onclick="this.previousSibling.value += 1">Count</button>';
    extension.mockModel(url, () => new Response(html, { headers: { 'Content-Type': 'text/html' } }));
    const sample = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const fail = Promise.withResolvers<void>();
    const old: string[] = [];
    const fresh: string[] = [];
    const pending: AbortSignal[] = [];
    let waiting = false;
    extension.mockModel(customModel.baseUrl, async request => {
      if ((await request.clone().json()).messages[1].content === 'Good morning.') {
        waiting = true;
        await sample.promise;
        return completion('早安');
      }
      const { target, paragraphs } = await translationRequest(request);
      const { id, text } = singleParagraph(paragraphs);
      if (target === 'Japanese') {
        fresh.push(text);
        return translated([{ id, text: '新' + text }]);
      }
      old.push(text);
      if (text === 'Back off.') {
        await fail.promise;
        return new Response(null, { status: 503, headers: { 'Retry-After': '3' } });
      }
      if (text !== 'Keep.') {
        pending.push(request.signal);
        await release.promise;
      }
      return translated([{ id, text: '旧' + text }]);
    });

    // A separate active window holds one cloud slot. The article has two
    // live transfers and another batch waiting on this shared profile.
    // The native shortcut helper targets the most recently opened window.
    const [article] = await Promise.all([
      extension.context.waitForEvent('page'),
      settings.evaluate(url => chrome.windows.create({ url }), url),
    ]);
    await article.getByLabel('Draft').fill('Saved');
    try {
      await settings.getByRole('button', { name: 'Test translation' }).click();
      await expect.poll(() => waiting).toBe(true);
      const panel = await extension.openPopup(article);
      await panel.getByRole('button', { name: 'Translate this page' }).click();
      await expect(panel.getByText('1 completed')).toBeVisible();
      await expect.poll(() => old).toEqual(texts.slice(0, 3));
      if (action === 'Retranslate') {
        await panel.getByRole('combobox', { name: 'Target language' }).selectOption('Japanese');
      }
      const failedAt = Date.now();
      fail.resolve();
      await expect.poll(() => old).toEqual(texts.slice(0, 4));
      await expect(panel.getByRole('heading', { name: 'Waiting to retry' })).toBeVisible();
      await expect(panel.getByText('4 pending')).toBeVisible();
      expect(pending).toHaveLength(2);
      if (action === 'shortcut') {
        await panel.close();
        await extension.shortcut('Y');
      } else if (action === 'change article') {
        await article.evaluate(() => history.pushState(null, '', '/another'));
      } else {
        await panel.getByRole('button', { name: action }).click();
      }
      await expect.poll(() => pending.every(signal => signal.aborted)).toBe(true);
      if (action === 'Cancel') await expect(panel.getByText('4 cancelled')).toBeVisible();
      sample.resolve();
      release.resolve();
      await expect(settings.getByText('早安')).toBeVisible();
      if (action === 'Retranslate') await expect(panel.getByText('5 completed')).toBeVisible();
      await new Promise(resolve => setTimeout(resolve, Math.max(0, failedAt + 3400 - Date.now())));
      expect(old).toEqual(texts.slice(0, 4));
      expect(fresh).toEqual(action === 'Retranslate' ? texts : []);
      await expect(article.locator('p')).toHaveText(texts.map((text, index) => {
        if (action === 'Retranslate') return text + '新' + text;
        return action === 'Cancel' && !index ? text + '旧' + text : text;
      }));
      if (!panel.isClosed()) await panel.close();
      await article.getByRole('button', { name: 'Count' }).click();
      await expect(article.getByLabel('Draft')).toHaveValue('Saved1');
      const reopened = await extension.openPopup(article);
      await expect(reopened.getByRole('region', { name: 'This page', exact: true })).toContainText('Reserved 0');
    } finally {
      sample.resolve();
      fail.resolve();
      release.resolve();
    }
  });
}
