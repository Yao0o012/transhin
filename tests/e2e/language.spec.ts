import { test, expect } from './extension';
import { openSettings } from './models';
import { mockTranslations, openArticle } from './reading';

test('A06 · a custom target survives reopening, leaving the interface language and page unchanged until translation', async ({ extension }) => {
  const article = await openArticle(extension, '<p>Dit hoofdstuk legt uit hoe u de bestanden op uw computer kunt bekijken.</p><p>A quiet morning.</p>');
  const sent: string[] = [];
  mockTranslations(extension, ({ target, paragraphs }) => paragraphs.map(({ id, text }) => {
    sent.push(`${target}: ${text}`);
    return { id, text: 'Een stille ochtend.' };
  }));
  const settings = await openSettings(extension, article);
  await settings.getByRole('link', { name: 'Preferences' }).click();
  const language = settings.getByRole('combobox', { name: 'Default target language' });
  await expect(language).toHaveValue('Simplified Chinese');
  await language.selectOption({ label: 'Custom…' });
  await settings.getByRole('textbox', { name: 'Custom language' }).fill(' Dutch ');
  await settings.getByRole('button', { name: 'Apply' }).click();
  await settings.reload();
  await expect(settings.getByRole('textbox', { name: 'Custom language' })).toHaveValue('Dutch');
  await expect(settings.getByRole('combobox', { name: 'Interface language' })).toHaveValue('browser');
  await settings.close();

  const popup = await extension.openPopup(article);
  await expect(popup.getByRole('textbox', { name: 'Custom language' })).toHaveValue('Dutch');
  expect(sent).toEqual([]);
  await expect(article.locator('body')).toHaveText('Dit hoofdstuk legt uit hoe u de bestanden op uw computer kunt bekijken.A quiet morning.');
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(article.getByText('Een stille ochtend.')).toBeVisible();
  expect(sent).toEqual(['Dutch: A quiet morning.']);
});

test('A06 · only a foreign heading and a traditional paragraph need Simplified Chinese translations', async ({ extension }) => {
  const article = await openArticle(extension, `<html lang="zh-CN"><meta charset="utf-8">
    <p>中文文档</p>
    <h2>Setup</h2>
    <p>我们用 React 和 TypeScript 编写组件。</p>
    <p>請閱讀這份說明。</p></html>`);
  const sent: string[] = [];
  mockTranslations(extension, ({ target, paragraphs }) => paragraphs.map(({ id, text }) => {
    sent.push(`${target}: ${text}`);
    return { id, text: text === 'Setup' ? '安装' : '请阅读这份说明。' };
  }));
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(article.getByText('安装', { exact: true })).toBeVisible();
  await expect(article.getByText('请阅读这份说明。', { exact: true })).toBeVisible();
  await expect(article.getByText('中文文档', { exact: true })).toBeVisible();
  await expect(article.getByText('我们用 React 和 TypeScript 编写组件。', { exact: true })).toBeVisible();
  expect(sent).toEqual(['Simplified Chinese: Setup', 'Simplified Chinese: 請閱讀這份說明。']);
});

test('A06 · an entirely matching page stays intact with no request and an explanation', async ({ extension }) => {
  const article = await openArticle(extension, '<meta charset="utf-8"><p>这篇文章介绍 React。</p><p>示例</p>');
  const sent: string[] = [];
  mockTranslations(extension, ({ paragraphs }) => paragraphs.map(({ id, text }) => {
    sent.push(text);
    return { id, text: '不应出现。' };
  }));
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(popup.getByText('Waiting for new text')).toBeVisible();
  await expect(popup.getByRole('button', { name: 'Pause' })).toBeEnabled();
  await expect(popup.getByRole('button', { name: 'Cancel' })).toBeEnabled();
  await expect(popup.getByRole('button', { name: 'Restore original' })).toBeEnabled();
  await expect(article.locator('body')).toHaveText('这篇文章介绍 React。示例');
  expect(sent).toEqual([]);
});

test('A06 · an English target skips English prose and still translates French on the same page', async ({ extension }) => {
  const article = await openArticle(extension, `<meta charset="utf-8">
    <h1>Setup</h1>
    <p>This chapter explains how to use your browser to explore the files in a project.</p>
    <h2>Overview</h2><h2>Install</h2>
    <p>This page explains how you can install the tools on your computer.</p>
    <h2>Usage</h2><p>Hello world!</p>
    <p>This is an example of a simple program for your computer.</p>
    <h2>Paramètres</h2>
    <p>Les paramètres de ce projet sont disponibles dans le menu principal.</p>
    <p>下一节</p>`);
  const settings = await openSettings(extension, article);
  await settings.getByRole('link', { name: 'Preferences' }).click();
  await settings.getByRole('combobox', { name: 'Default target language' }).selectOption({ label: 'English' });
  await settings.close();

  const sent: string[] = [];
  mockTranslations(extension, ({ target, paragraphs }) => paragraphs.map(({ id, text }) => {
    sent.push(`${target}: ${text}`);
    return { id, text: text === '下一节' ? 'Next section' : 'Project settings are available in the main menu.' };
  }));
  const popup = await extension.openPopup(article);
  await popup.getByRole('button', { name: 'Translate this page' }).click();
  await extension.answerPermission(true);
  await expect(article.getByText('Next section')).toBeVisible();
  expect(sent).toEqual(['English: Paramètres', 'English: Les paramètres de ce projet sont disponibles dans le menu principal.', 'English: 下一节']);
});
