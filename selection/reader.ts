import { migrationNotice } from '../preferences';
import { restoreCode } from '../translation/code';
import { request } from '../translation/client';
import { sameSelection, type PageChoice, type Selection } from '../translation/protocol';
import { matches, readLookup, readRange, readSelection, type SelectedText } from './range';
import type { SelectionSettings } from './settings';
import { createSelectionView } from './view';
import { wordBlock } from './word';

export function createSelectionReader(choice: () => PageChoice) {
  const view = createSelectionView(() => {
    if (current && matches(current, readSelection())) translate();
    else close();
  }, close);
  const { t } = view;
  let current: SelectedText | undefined;
  let active: AbortController | undefined;

  const guard = new MutationObserver(() => {
    if (current && !matches(current, readRange(current.range))) close();
  });

  function close() {
    guard.disconnect();
    active?.abort();
    active = undefined;
    current = undefined;
    view.close();
  }

  function update() {
    if (current && view.selectingResult()) return;
    const source = readSelection();
    if (current && matches(current, source)) return;
    close();
    if (!source) return;
    current = source;
    view.show(source.range);
    void settings().then(resolved => {
      if (resolved && current === source && !active) view.appearance(resolved);
    });
  }

  function settings(): Promise<SelectionSettings> {
    return chrome.runtime.sendMessage({
      type: 'selection.settings', choice: choice(),
    }).catch(() => undefined);
  }

  function translate(menuText?: string) {
    if (document.hidden) return false;
    // A menu may remain open while the page changes. Never use its text as the source.
    const source = menuText === undefined || menuText.trim() === getSelection()?.toString().trim()
      ? readLookup() : undefined;
    if (!source) {
      close();
      active = new AbortController();
      const { signal } = active;
      void settings().then(resolved => {
        if (signal.aborted || document.hidden) return;
        if (resolved) view.appearance(resolved);
        view.display(document.createRange(), t('Select readable text on this page, then try again.',
          '请在当前页面选择可阅读的正文，再试一次。'), 'error');
      });
      return false;
    }
    if (current && matches(current, source) && active) return true;
    close();
    current = source;
    start(source);
    return true;
  }

  function start(source: SelectedText, original?: Selection) {
    active = new AbortController();
    // A sibling outside the range can change a word's meaning.
    const context = source.context && source.word && wordBlock(source.word.node);
    const root = context ?? source.range.commonAncestorContainer;
    guard.observe(root, { attributes: true, childList: true, characterData: true, subtree: true });
    for (let parent = root.parentElement; parent; parent = parent.parentElement) {
      guard.observe(parent, { attributes: true, childList: true });
    }
    const { signal } = active;
    void run(source, signal, original).catch(() => {
      if (!signal.aborted) view.display(source.range, t('Translation failed.', '翻译失败。'), 'error');
    }).finally(() => {
      if (active?.signal === signal) active = undefined;
    });
  }

  function valid(source: SelectedText) {
    return current === source && matches(source, view.selectingResult() ? readRange(source.range) : readSelection());
  }

  async function run(source: SelectedText, signal: AbortSignal, original?: Selection) {
    const resolved = await settings();
    if (signal.aborted) return;
    if (!valid(source)) return close();
    if (!resolved) return view.display(source.range, migrationNotice, 'error');
    view.appearance(resolved);
    const changed = t('Settings changed. Select the text again.', '设置已更改，请重新选择文字。');
    // A retry may verify the latest preferences but can only send to the original revision.
    if (original && (!resolved.selection || !sameSelection(original, resolved.selection))) {
      return view.display(source.range, changed, 'error');
    }
    if (!resolved.selection) {
      return view.display(source.range, t('Choose a model in Settings.', '请在设置中选择模型。'), 'error');
    }
    const selection = original ?? resolved.selection;
    view.display(source.range, t('Translating…', '正在翻译…'), 'pending');
    const id = crypto.getRandomValues(new Uint32Array(3)).join('-');
    const reply = await request({
      ...selection,
      operation: source.word
        ? { id, mode: 'word', text: source.text, language: resolved.language, ...source.context }
        : { id, mode: 'translation', text: source.text },
    }, signal);
    if (signal.aborted) return;
    if (!valid(source)) return close();
    const text = 'result' in reply && restoreCode(reply.result, source.code);
    if (text) view.display(source.range, text);
    else if ('error' in reply && reply.error === 'permission') {
      const host = new URL(selection.model.baseUrl).host;
      view.display(source.range, t(`Allow access to ${host} in Settings using “Load models”, then select the text again.`,
        `请在设置中点击“获取模型列表”授权访问 ${host}，再重新选择文字。`), 'error');
    } else if ('error' in reply && reply.error === 'changed') {
      view.display(source.range, changed, 'error');
    } else if ('error' in reply && (reply.error === 'auth' || reply.error === 'quota')) {
      view.display(source.range, t('Check the model in Settings.', '请在设置中检查模型。'), 'error');
    } else view.display(source.range, t('Translation failed.', '翻译失败。'), 'error', () => {
      if (active || document.hidden || current !== source) return;
      if (!valid(source)) return close();
      start(source, selection);
    });
  }

  document.addEventListener('selectionchange', update);
  update();
  return { translate, close };
}
