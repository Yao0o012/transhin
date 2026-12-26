import { expect, test } from './extension';
import { customModel, openSettings, saveModel } from './models';
import { completion, mockTranslations } from './reading';

test('C01/C02 · choose a default style by keyboard across themes and keep it after restart', async ({ extension }) => {
  const preferences = 'chrome-extension://' + extension.id + '/options.html#preferences';
  const settings = extension.context.pages()[0]!;
  await settings.goto(preferences);
  const group = settings.getByRole('group', { name: 'Default translation style' });
  const general = group.getByRole('radio', { name: 'General translation' });
  await expect(general).toBeChecked();
  await expect(general).toHaveAccessibleDescription(/natural.*complete/i);
  const technical = group.getByRole('radio', { name: 'Technical documentation' });
  await expect(technical).toHaveAccessibleDescription(/conditions.*order/i);
  await expect(group.getByRole('radio', { name: 'Academic papers' })).toHaveAccessibleDescription(/citations.*units/i);
  await expect(group.getByRole('radio', { name: 'Language learning' })).toHaveAccessibleDescription(/clause order/i);
  await general.press('ArrowDown');
  await expect(technical).toBeFocused();
  await expect(technical).toBeChecked();
  await expect(group.getByRole('status')).toContainText(/saved/i);

  await settings.getByRole('radio', { name: 'Light' }).check();
  await settings.getByRole('combobox', { name: 'Interface language' }).selectOption('zh-CN');
  const styles = settings.getByRole('group', { name: '默认翻译风格' });
  await expect(styles.getByRole('radio', { name: '技术文档' })).toBeChecked();
  await settings.getByRole('radio', { name: '深色' }).check();
  await styles.getByRole('radio', { name: '技术文档' }).press('ArrowDown');
  await expect(styles.getByRole('radio', { name: '学术论文' })).toBeFocused();
  await expect(styles.getByRole('status')).toContainText('已保存');

  await extension.restart();
  const reopened = extension.context.pages()[0]!;
  await reopened.goto(preferences);
  await expect(reopened.getByRole('radio', { name: '学术论文' })).toBeChecked();
  await expect(reopened.getByRole('radio', { name: '深色' })).toBeChecked();
  expect(extension.requests).toEqual([]);
});

const passage = 'If the reading is below 5 ms, do not restart the worker [12].';
const examples = [
  { name: 'Technical documentation', requirements: [/conditions/i, /order/i, /negation/i],
    result: '如果读数低于 5 ms，请勿重启工作进程 [12]。' },
  { name: 'Academic papers', requirements: [/citation/i, /units/i, /qualif/i, /uncertaint/i],
    result: '若读数低于 5 ms，则不应重启工作进程 [12]。' },
  { name: 'Language learning', requirements: [/clause/i, /order/i],
    result: '如果读数低于 5 ms，就不要重启工作进程 [12]。' },
  { name: 'General translation', requirements: [/natural/i, /complete/i, /tone/i],
    result: '读数低于 5 ms 时，请勿重启工作进程 [12]。' },
];

test('C02 · the panel sends only the chosen style for the same passage and excludes it from model checks', async ({ extension }) => {
  const settings = await openSettings(extension);
  await saveModel(settings);
  await settings.getByRole('link', { name: 'Preferences' }).click();
  await settings.getByRole('radio', { name: 'Technical documentation' }).check();
  await settings.getByRole('link', { name: 'Models' }).click();
  const checks: unknown[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    if (request.method === 'GET') {
      checks.push([request.url, await request.text()]);
      return Response.json({ data: [{ id: customModel.modelId }] });
    }
    const { messages } = await request.json();
    checks.push(messages);
    return completion('早上好。');
  });
  expect(extension.requests).toEqual([]);
  await settings.getByRole('button', { name: 'Load models' }).click();
  await extension.answerPermission(true);
  await expect(settings.getByText(/Models loaded/)).toBeVisible();
  await settings.getByRole('button', { name: 'Test translation' }).click();
  await expect(settings.getByText('早上好。')).toBeVisible();
  expect(checks).toEqual([[customModel.baseUrl + '/models', ''], [
    { role: 'system', content: expect.stringMatching(/Simplified Chinese/i) },
    { role: 'user', content: 'Good morning.' },
  ]]);
  expect(JSON.stringify(checks)).not.toMatch(/conditions|negation|step order/i);

  await settings.getByRole('link', { name: 'Preferences' }).click();
  const article = extension.context.pages()[0]!;
  await article.route('https://reader.test/**', route => route.fulfill({
    contentType: 'text/html', body: '<p>' + passage + '</p>',
  }));
  await article.goto('https://reader.test/measurements');
  const expectedTraffic = [
    'GET https://model.test/proxy/v1/models',
    'POST https://model.test/proxy/v1/chat/completions',
    'GET https://reader.test/measurements',
  ];
  const sent: string[][] = [];
  mockTranslations(extension, async ({ target, paragraphs }, request) => {
    const { messages } = await request.json();
    const system = messages[0].content;
    const matching = examples.filter(({ requirements }) => requirements.every(pattern => pattern.test(system)));
    sent.push([target, ...paragraphs.map(item => item.text), ...matching.map(item => item.name)]);
    return paragraphs.map(({ id }) => ({ id, text: matching[0]?.result ?? 'Unknown style' }));
  });
  for (const [index, example] of examples.entries()) {
    await settings.bringToFront();
    await settings.getByRole('radio', { name: example.name }).check();
    const panel = await extension.openPopup(article);
    await expect(panel.getByRole('main')).toContainText(example.name);
    await expect(panel.getByRole('main')).toContainText(customModel.baseUrl);
    await expect(panel.getByRole('combobox', { name: 'Target language' })).toHaveValue('Simplified Chinese');
    await expect(panel.getByText(/new and edited text.*retries.*may incur charges/i)).toBeVisible();
    expect(extension.requests).toEqual(expectedTraffic);
    await panel.getByRole('button', { name: 'Translate this page' }).click();
    await expect(article.getByText(example.result, { exact: true })).toBeVisible();
    expectedTraffic.push('POST https://model.test/proxy/v1/chat/completions');
    expect(sent[index]).toEqual(['Simplified Chinese', passage, example.name]);
    await panel.getByRole('button', { name: 'Restore original' }).click();
    await expect(article.locator('body')).toHaveText(passage);
    await panel.close();
  }
  expect(extension.requests).toEqual(expectedTraffic);
});

test('C02 · the page shortcut starts with the saved style after restart and restores without replaying', async ({ extension }) => {
  const first = await openSettings(extension);
  await saveModel(first);
  await first.getByRole('link', { name: 'Preferences' }).click();
  await first.getByRole('radio', { name: 'Technical documentation' }).check();
  await expect(first.getByRole('status')).toContainText(/saved/i);
  await extension.restart();

  const sent: string[][] = [];
  mockTranslations(extension, async ({ target, paragraphs }, request) => {
    const { messages } = await request.json();
    const matching = examples.filter(({ requirements }) => requirements.every(pattern => pattern.test(messages[0].content)));
    sent.push([target, ...paragraphs.map(item => item.text), ...matching.map(item => item.name)]);
    return paragraphs.map(({ id }) => ({ id, text: matching[0]?.result ?? 'Unknown style' }));
  });
  const article = extension.context.pages()[0]!;
  await article.route('https://reader.test/**', route => route.fulfill({
    contentType: 'text/html', body: '<p>' + passage + '</p>',
  }));
  await article.goto('https://reader.test/measurements');
  const [panel] = await Promise.all([
    extension.context.waitForEvent('page', page => page.url() === 'chrome-extension://' + extension.id + '/popup.html'),
    extension.shortcut('Y'),
  ]);
  await expect(panel.getByRole('main')).toContainText('Technical documentation');
  await panel.getByRole('button', { name: 'Allow access to model.test' }).click();
  await extension.answerPermission(true);
  await expect(panel.getByRole('button', { name: 'Allow access to model.test' })).toHaveCount(0);
  await panel.close();
  expect(extension.requests).toEqual(['GET https://reader.test/measurements']);

  for (const [index, example] of examples.entries()) {
    if (index > 0) {
      const settings = await extension.context.newPage();
      await settings.goto('chrome-extension://' + extension.id + '/options.html#preferences');
      await settings.getByRole('radio', { name: example.name }).check();
      await expect(settings.getByRole('status')).toContainText(/saved/i);
      await settings.close();
      await article.bringToFront();
    }
    expect(sent).toHaveLength(index);
    await extension.shortcut('Y');
    await expect(article.getByText(example.result, { exact: true })).toBeVisible();
    expect(sent[index]).toEqual(['Simplified Chinese', passage, example.name]);
    await extension.shortcut('Y');
    await expect(article.locator('body')).toHaveText(passage);
    expect(sent).toHaveLength(index + 1);
  }
});
