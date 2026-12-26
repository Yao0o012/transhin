import { expect, test } from './extension';
import { customModel, openSettings } from './models';
import { addPrompt } from './prompts';
import { openArticle, singleParagraph, translationRequest } from './reading';

test('D28/D30 · mixed totals identify estimates from the messages and raw reply only', async ({ extension }) => {
  const logs: string[] = [];
  extension.context.on('console', message => logs.push(message.text()));
  const article = await openArticle(extension, `
    <section><p>Reported total only.</p></section>
    <section><p>Reported input only.</p></section>
    <section><p>Reported output only.</p></section>
    <section><p>Wire marker 🙂 <code>local-command-only --sample</code>.</p></section>`);
  const settings = await openSettings(extension, article);
  await settings.getByRole('link', { name: 'Custom prompts' }).click();
  await addPrompt(settings, 'Guide', 'Example prompt 中文 🕊️.');
  await settings.getByRole('button', { name: 'Set as default' }).click();
  await expect(settings.getByText('Default', { exact: true })).toBeVisible();
  await settings.getByRole('link', { name: 'Usage and performance' }).click();

  const inputs: string[] = [];
  const outputs: string[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const { text, id } = singleParagraph((await translationRequest(request)).paragraphs);
    const messages = JSON.stringify((await request.json()).messages);
    expect(messages).toContain('Example prompt');
    expect(messages).not.toMatch(/local-command-only|synthetic-reading-key/);
    expect(request.headers.get('Authorization')).toContain(customModel.apiKey);
    if (text.startsWith('Reported total')) return Response.json({ usage: { total_tokens: 50 } });
    if (text.startsWith('Reported input')) {
      const content = '  invalid marker 你   ';
      outputs.push(content);
      return Response.json({ usage: { prompt_tokens: 40, total_tokens: 30 }, choices: [{ message: { content } }] });
    }
    inputs.push(messages);
    if (text.startsWith('Reported output')) return Response.json({ usage: { completion_tokens: 10 } });
    expect(text).toContain('[[CODE_0]]');
    const content = '   ' + JSON.stringify({ translations: [{ id, text: '原始输出🙂 [[CODE_0]]。' }] }) + '\n';
    outputs.push(content);
    return Response.json({ choices: [{ message: { content } }] });
  });

  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(panel.getByText('3 failed')).toBeVisible();
  await expect(article.locator('p').last()).toContainText('原始输出🙂 local-command-only --sample。');
  expect(inputs).toHaveLength(2);
  expect(outputs).toHaveLength(2);
  const count = (texts: string[]) => texts.reduce((sum, text) => sum + Math.ceil(Buffer.byteLength(text) / 3), 0);
  const input = count(inputs);
  const output = count(outputs);
  for (const region of [
    panel.getByRole('region', { name: 'This page' }),
    panel.getByRole('region', { name: 'Today' }),
    settings.getByRole('region', { name: 'Today' }),
  ]) {
    await expect(region).toContainText(`${100 + input + output} tokens`);
    await expect(region).toContainText(`Input ${40 + input} (${input} estimated)`);
    await expect(region).toContainText(`Output ${10 + output} (${output} estimated)`);
    await expect(region).toContainText('Unsplit 50');
  }
  for (const page of [panel, settings]) {
    await expect(page.getByText(/actual charges may differ/i)).toBeVisible();
    await expect(page.getByText(/may be high/i)).toHaveCount(0);
  }
  const storage = await settings.evaluate(async () => {
    const session = await chrome.storage.session.get();
    return [await chrome.storage.local.get('usage'), ...Object.entries(session).filter(([k]) => k.startsWith('usage'))];
  });
  expect(JSON.stringify([logs, storage])).not.toMatch(/Wire marker|Example prompt|invalid marker|原始输出|private-token|synthetic-reading-key|local-command-only/);
  expect(extension.requests).toEqual(['GET https://reader.test/article?private-token',
    ...Array(4).fill('POST ' + customModel.baseUrl + '/chat/completions')]);
});

test('D31 · a disconnect and a timeout with no text each count once and warn before a successful retry', async ({ extension }) => {
  const article = await openArticle(extension, '<p>After a disconnect.</p>');
  const settings = await openSettings(extension, article);
  await settings.getByRole('link', { name: 'Usage and performance' }).click();
  const inputs: number[] = [];
  extension.mockModel(customModel.baseUrl, async request => {
    const { id } = singleParagraph((await translationRequest(request)).paragraphs);
    inputs.push(Math.ceil(Buffer.byteLength(JSON.stringify((await request.json()).messages)) / 3));
    if (inputs.length === 1) return Response.error();
    if (inputs.length === 2) return new Response(null, { status: 408 });
    const content = JSON.stringify({ translations: [{ id, text: '重试成功。' }] });
    return Response.json({ usage: { prompt_tokens: 40, completion_tokens: 10, total_tokens: 1 }, choices: [{ message: { content } }] });
  });
  const panel = await extension.openPopup(article);
  await panel.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(panel.getByText('1 completed')).toBeVisible({ timeout: 10_000 });
  expect(inputs).toHaveLength(3);
  const projected = inputs[0]! + inputs[1]!;
  for (const region of [
    panel.getByRole('region', { name: 'This page' }),
    panel.getByRole('region', { name: 'Today' }),
    settings.getByRole('region', { name: 'Today' }),
  ]) {
    await expect(region).toContainText(`${50 + projected * 2} tokens`);
    await expect(region).toContainText(`Input ${40 + projected} (${projected} estimated)`);
    await expect(region).toContainText(`Output ${10 + projected} (${projected} estimated)`);
  }
  for (const page of [panel, settings]) await expect(page.getByText(/may be high/i)).toBeVisible();
});
