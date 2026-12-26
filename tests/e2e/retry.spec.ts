import { expect, test } from './extension';
import { customModel, openSettings } from './models';
import { completion, mockTranslations, openArticle, translationRequest, singleParagraph } from './reading';

test('A09 · only a reader-selected failure retries, leaving other results and links intact', async ({ extension }) => {
  const article = await openArticle(extension, `
    <p>Read the <a href="/guide">guide</a>.</p>
    <p>Another paragraph.</p>
    <p>Last paragraph.</p>`);
  const sent: string[] = [];
  const markup = '<a href="https://wrong.test">click</a><img src="https://wrong.test/img" onerror="document.title=1"><script>document.title=2</script>';
  mockTranslations(extension, ({ paragraphs }) => paragraphs.flatMap(({ id, text }) => {
    sent.push(text);
    if (text === 'Read the guide.') return [{ id, text: markup }];
    if (text === 'Last paragraph.') return [{ id: 'unknown', text: '猜测。' }];
    if (sent.filter(item => item === text).length === 1) {
      return [{ id, text: '存疑。' }, { id, text: '冲突。' }];
    }
    return [{ id, text: '另一段。' }];
  }));
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await popup.close();
  const retry = article.getByRole('button', { name: 'Retry' });
  await expect(retry).toHaveCount(2);
  await expect(article.getByText('Translation failed', { exact: false })).toHaveCount(2);
  await expect(article.locator('body')).not.toContainText(/猜测。|存疑。|冲突。/);
  await retry.last().evaluate(button => (button as HTMLElement).click());
  await retry.first().click();
  await expect(article.getByText('另一段。', { exact: true })).toBeVisible();
  await expect(retry).toHaveCount(1);
  await expect(article.getByText('Translation failed', { exact: false })).toHaveCount(1);
  await expect(article.getByText(markup, { exact: true })).toBeVisible();
  await expect(article.getByRole('link')).toHaveAttribute('href', '/guide');
  await expect(article).toHaveTitle('');
  expect(extension.requests.some(url => url.includes('wrong.test'))).toBe(false);
  expect(sent).toEqual(['Read the guide.', 'Another paragraph.', 'Last paragraph.', 'Another paragraph.']);
});

test('A09 · malformed JSON gets a localized retry without interrupting the next paragraph', async ({ extension }) => {
  const article = await openArticle(extension, '<p>Bad response.</p><hr><p>Good response.</p>');
  const settings = await openSettings(extension, article);
  await settings.getByRole('link', { name: 'Preferences' }).click();
  await settings.getByRole('combobox', { name: 'Interface language' }).selectOption({ label: '简体中文' });
  await settings.close();
  extension.mockModel(customModel.baseUrl, async request => {
    const { paragraphs } = await translationRequest(request);
    const { id, text } = singleParagraph(paragraphs);
    const content = text === 'Bad response.' ? '{"translations":['
      : JSON.stringify({ translations: [{ id, text: '正常。' }] });
    return completion(content);
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: '翻译此页' }).click();
  await extension.answerPermission(true);
  await expect(article.getByText('正常。')).toBeVisible();
  await expect(article.getByText('翻译失败')).toBeVisible();
  await expect(article.getByRole('button', { name: '重试' })).toBeVisible();
});

test('A09 · an escaped credential echoed in model JSON cannot reach the page', async ({ extension }) => {
  const article = await openArticle(extension, '<p>Check the answer.</p>');
  extension.mockModel(customModel.baseUrl, async request => {
    const { paragraphs } = await translationRequest(request);
    const content = JSON.stringify({ translations: [{ id: singleParagraph(paragraphs).id, text: customModel.apiKey }] })
      .replace('synthetic', '\\u0073ynthetic');
    return completion(content);
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(article.getByRole('button', { name: 'Retry' })).toBeVisible();
  await expect(article.locator('body')).not.toContainText(customModel.apiKey);
});

test('A07/A09 · a dropped inline code placeholder requires a retry before rendering', async ({ extension }) => {
  const article = await openArticle(extension, '<p>Run <code>build --test</code> before release.</p>');
  const sent: string[] = [];
  mockTranslations(extension, ({ paragraphs }) => paragraphs.map(({ id, text }) => {
    sent.push(text);
    const command = text.slice('Run '.length, -' before release.'.length);
    return { id, text: sent.length === 1 ? '缺少命令。' : `发布前请运行 ${command}。` };
  }));
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  const retry = article.getByRole('button', { name: 'Retry' });
  await expect(retry).toBeVisible();
  await expect(article.getByText('缺少命令。')).toHaveCount(0);
  await popup.close();
  await retry.click();
  await expect(article.getByText('发布前请运行 build --test。', { exact: true })).toBeVisible();
  await expect(retry).toHaveCount(0);
  expect(sent).toHaveLength(2);
  expect(sent[0]).toBe(sent[1]);
  expect(sent.join('')).not.toContain('build --test');
});

test('A09/A12 · retries cannot overwrite edits, replaced nodes or a restored page', async ({ extension }) => {
  const article = await openArticle(extension, `
    <p id="edit">Text to edit.</p><hr><p id="replace">Text to replace.</p><hr>
    <p>Still reading.</p><hr><p>Leave this alone.</p>`);
  const sent: string[] = [];
  const release = Promise.withResolvers<void>();
  const stopped = Promise.withResolvers<void>();
  mockTranslations(extension, async ({ paragraphs }, request) => {
    const { id, text } = singleParagraph(paragraphs);
    const retrying = sent.includes(text);
    sent.push(text);
    if (text === 'Edited text.' || text === 'New replacement.') return [{ id, text: '译 ' + text }];
    if (!retrying) return [];
    if (text === 'Text to edit.') {
      await article.locator('#edit').evaluate(node => { node.firstChild!.textContent = 'Edited text.'; });
    } else if (text === 'Text to replace.') {
      await article.locator('#replace').evaluate(node => {
        const replacement = document.createElement('p');
        replacement.textContent = 'New replacement.';
        node.replaceWith(replacement);
      });
    } else {
      request.signal.addEventListener('abort', () => stopped.resolve());
      await release.promise;
    }
    return [{ id, text: '迟到的译文。' }];
  });
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  const retry = article.getByRole('button', { name: 'Retry' });
  await expect(retry).toHaveCount(4);
  await popup.close();
  await retry.first().click();
  await expect(article.getByText('译 Edited text.', { exact: true })).toBeVisible();
  await retry.first().click();
  await expect(article.getByText('译 New replacement.', { exact: true })).toBeVisible();
  await retry.first().click();
  await expect.poll(() => sent.slice(4)).toEqual([
    'Text to edit.', 'Edited text.', 'Text to replace.', 'New replacement.', 'Still reading.',
  ]);
  await expect(article.getByText('迟到的译文。')).toHaveCount(0);
  await expect(article.getByText('Retrying…')).toHaveCount(1);
  await expect(retry).toHaveCount(1);
  const reopened = await extension.openPopup(article);
  await expect(reopened.getByText('5 / 6')).toBeVisible();
  await expect(reopened.getByText('2 completed')).toBeVisible();
  await expect(reopened.getByText('1 failed')).toBeVisible();
  await expect(reopened.getByText('2 skipped')).toBeVisible();
  await reopened.getByRole('button', { name: 'Restore original' }).click();
  await stopped.promise;
  release.resolve();
  await expect(article.locator('body')).toHaveText('Edited text.New replacement. Still reading.Leave this alone.');
});
