import { migrationNotice } from '../preferences';
import { restoreCode } from '../translation/code';
import { request } from '../translation/client';
import type { PageChoice } from '../translation/protocol';
import { matches, readLookup, readRange, readSelection, type SelectedText } from './range';
import type { SelectionSettings } from './settings';
import { createSelectionView } from './view';
import { wordBlock } from './word';

export function createSelectionReader(choice: () => PageChoice) {
  const view = createSelectionView(() => {
    if (current && matches(current, readSelection())) translate();
    else close();
  }, close);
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
    const source = readSelection();
    if (current && matches(current, source)) return;
    close();
    if (!source) return;
    current = source;
    view.show(source.range);
  }

  function translate() {
    const source = readLookup();
    if (!source || document.hidden) return false;
    if (current && matches(current, source) && active) return true;
    close();
    current = source;
    active = new AbortController();
    view.display(source.range, 'Translating…');
    // A sibling outside the range can change a word's meaning.
    const context = source.context && source.word && wordBlock(source.word.node);
    const root = context ?? source.range.commonAncestorContainer;
    guard.observe(root, { attributes: true, childList: true, characterData: true, subtree: true });
    for (let parent = root.parentElement; parent; parent = parent.parentElement) {
      guard.observe(parent, { attributes: true, childList: true });
    }
    const { signal } = active;
    void run(source, signal).catch(() => {
      if (!signal.aborted) view.display(source.range, 'Translation failed.', true);
    }).finally(() => {
      if (active?.signal === signal) active = undefined;
    });
    return true;
  }

  async function run(source: SelectedText, signal: AbortSignal) {
    const settings: SelectionSettings = await chrome.runtime.sendMessage({
      type: 'selection.settings', choice: choice(),
    }).catch(() => undefined);
    if (signal.aborted) return;
    if (!matches(source, readSelection())) return close();
    if (!settings) return view.display(source.range, migrationNotice, true);
    if (!settings.selection) return view.display(source.range, 'Choose a model in Settings.', true);
    const id = crypto.getRandomValues(new Uint32Array(3)).join('-');
    const reply = await request({
      ...settings.selection,
      operation: source.word
        ? { id, mode: 'word', text: source.text, language: settings.language, ...source.context }
        : { id, mode: 'translation', text: source.text },
    }, signal);
    if (signal.aborted) return;
    if (!matches(source, readSelection())) return close();
    const text = 'result' in reply && restoreCode(reply.result, source.code);
    if (text) view.display(source.range, text);
    else if ('error' in reply && reply.error === 'permission') {
      const host = new URL(settings.selection.model.baseUrl).host;
      view.display(source.range, `Allow access to ${host} in Settings using “Load models”, then select the text again.`, true);
    } else view.display(source.range, 'Translation failed.', true);
  }

  document.addEventListener('selectionchange', update);
  update();
  return { translate, close };
}
