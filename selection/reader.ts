import { literalDigest } from '../cache/key';
import { maxAutomaticRetries } from '../models/failure';
import { accessRemoved } from '../models/profile';
import type { AccountStop } from '../models/availability';
import { modelAdvice } from '../ui/modelAdvice';
import { migrationNotice } from '../preferences';
import { restoreCode } from '../translation/code';
import { checkRules, request, retryDeadline, wait } from '../translation/client';
import type { PageChoice, Selection } from '../translation/protocol';
import { focusedFrame, matches, readLookup, readRange, readSelection, type SelectedText } from './range';
import { sameLookup, type LookupSelection, type SelectionRequest } from './format';
import type { SelectionSettings } from './settings';
import { createSelectionView } from './view';
import { wordBlock } from './word';

function waitForVisibility(signal: AbortSignal) {
  return new Promise<void>(resolve => {
    function finish() {
      document.removeEventListener('visibilitychange', finish);
      signal.removeEventListener('abort', finish);
      resolve();
    }
    document.addEventListener('visibilitychange', finish);
    signal.addEventListener('abort', finish);
  });
}

export function createSelectionReader(choice: () => PageChoice, watchAccess: () => void) {
  const view = createSelectionView(() => {
    if (current && matches(current, readSelection())) translate();
    else close();
  }, close);
  const { t } = view;
  let current: SelectedText | undefined;
  let active: AbortController | undefined;
  let pending: LookupSelection | undefined;

  function changedMessage() {
    return t('Settings changed. Select the text again.', '设置已更改，请重新选择文字。');
  }

  async function checkPendingRules() {
    const operation = active;
    if (!operation || !pending) return;
    const status = await checkRules({ ...pending, prompt: pending.rules?.prompt });
    if (status !== 'valid' && operation === active && current && !operation.signal.aborted) {
      operation.abort();
      view.display(current.range, changedMessage(), 'error');
    }
  }

  function showAccountError(source: SelectedText, code: AccountStop['code']) {
    const advice = modelAdvice(t)[code];
    view.display(source.range, advice + ' ' + t('Test again in Settings.', '请在设置中重新试译。'), 'error');
  }

  function stopAccount({ id, revision, code }: AccountStop) {
    if (!active || !current || pending?.model.id !== id || pending.model.revision !== revision) return;
    active.abort();
    showAccountError(current, code);
  }

  function showPermissionError(source: SelectedText, model: Selection['model']) {
    const host = new URL(model.baseUrl).host;
    view.display(source.range, t(`Allow access to ${host} in Settings using “Load models”, then select the text again.`,
      `请在设置中点击“获取模型列表”授权访问 ${host}，再重新选择文字。`), 'error');
  }

  function revoke(origins: string[]) {
    if (!active || !current || !pending || !accessRemoved(pending.model.baseUrl, origins)) return;
    active.abort();
    showPermissionError(current, pending.model);
  }

  function checkSource() {
    if (current && !matches(current, readRange(current.range))) close();
  }
  const guard = new MutationObserver(checkSource);
  let visibilityTimer: number | undefined;

  function close() {
    guard.disconnect();
    window.clearInterval(visibilityTimer);
    visibilityTimer = undefined;
    active?.abort();
    active = undefined;
    pending = undefined;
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

  function settings(direct = false): Promise<SelectionSettings> {
    return chrome.runtime.sendMessage({
      type: 'selection.settings', choice: choice(), direct,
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

  function start(source: SelectedText, original?: LookupSelection) {
    active = new AbortController();
    // Scripted CSS state (e.g. input.checked) may change without events or
    // mutations. Recheck only the active lookup, never the rest of the page.
    visibilityTimer ??= window.setInterval(checkSource, 350);
    // A sibling outside the range can change a word's meaning.
    const context = source.word && wordBlock(source.word.node);
    const root = context ?? source.range.commonAncestorContainer;
    guard.observe(root, { attributes: true, childList: true, characterData: true, subtree: true });
    for (let parent = root.parentElement; parent; parent = parent.parentElement) {
      guard.observe(parent, { attributes: true, childList: true });
    }
    const { signal } = active;
    void run(source, signal, original).catch(() => {
      if (!signal.aborted) view.display(source.range, t('Translation failed.', '翻译失败。'), 'error');
    }).finally(() => {
      if (active?.signal === signal) {
        active = undefined;
        pending = undefined;
      }
    });
  }

  function valid(source: SelectedText) {
    return current === source && matches(source, view.selectingResult() ? readRange(source.range) : readSelection());
  }

  async function run(source: SelectedText, signal: AbortSignal, original?: LookupSelection) {
    const resolved = await settings(!source.lookup);
    if (signal.aborted) return;
    if (!valid(source)) return close();
    if (!resolved) return view.display(source.range, migrationNotice, 'error');
    view.appearance(resolved);
    const changed = changedMessage();
    // A retry may verify the latest preferences but can only send to the original revision.
    if (original && !sameLookup(original, resolved.selection)) {
      return view.display(source.range, changed, 'error');
    }
    if (!resolved.selection) {
      return view.display(source.range, t('Choose a model in Settings.', '请在设置中选择模型。'), 'error');
    }
    if (!source.lookup && !resolved.selection.rules) {
      return view.display(source.range, t('The prompt was deleted. Check the panel.', '提示词已删除，请在面板中重新选择。'), 'error');
    }
    const selection = original ?? resolved.selection;
    pending = selection;
    watchAccess();
    view.display(source.range, t('Translating…', '正在翻译…'), 'pending');
    const id = crypto.getRandomValues(new Uint32Array(3)).join('-');
    const input: SelectionRequest = {
      ...selection, manual: !!original,
      operation: source.lookup
        ? {
          id, mode: 'word', text: source.text, language: resolved.language,
          wholeWord: source.lookup.wholeWord, ...source.lookup.context,
        }
        : { id, mode: 'translation', text: source.text, literalDigest: literalDigest(source.code), ...source.edges },
    };
    const verify = () => !document.hidden && valid(source);
    const waiting = (queued: boolean) => {
      if (!signal.aborted) view.display(source.range, queued
        ? t('Waiting for a translation slot…', '正在等待翻译名额…')
        : t('Translating…', '正在翻译…'), 'pending');
    };
    const positions = new Map([[id, {}]]);
    let reply = await request(input, signal, verify, 0, waiting, positions);
    let retries = 0;
    while (!signal.aborted) {
      // An existing cooldown or an inactive tab hasn't sent anything to the service.
      let deadline: number;
      if ('waitUntil' in reply) deadline = reply.waitUntil;
      else if ('inactive' in reply) deadline = Date.now();
      else {
        const next = retryDeadline(reply, retries);
        if (!next || retries >= maxAutomaticRetries) break;
        retries++;
        deadline = next;
      }
      view.display(source.range, t('Waiting to retry', '正在等待重试'), 'pending');
      while (!signal.aborted && Date.now() < deadline) await wait(deadline - Date.now(), signal);
      while (!signal.aborted && document.hidden) await waitForVisibility(signal);
      if (signal.aborted) return;
      const latest = await settings(!source.lookup);
      if (signal.aborted) return;
      if (!valid(source)) return close();
      if (!sameLookup(selection, latest?.selection)) return view.display(source.range, changed, 'error');
      view.display(source.range, t('Translating…', '正在翻译…'), 'pending');
      reply = await request(input, signal, verify, retries, waiting, positions);
    }
    if (signal.aborted) return;
    if (!valid(source)) return close();
    if ('withdrawn' in reply) return close();
    const text = 'result' in reply && restoreCode(reply.result, source.code);
    if (text) {
      view.display(source.range, text);
      reply.acknowledge?.([id]);
      return;
    }
    reply.acknowledge?.([]);
    if ('error' in reply && reply.error === 'permission') {
      showPermissionError(source, selection.model);
    } else if ('error' in reply && (reply.error === 'changed' || reply.error === 'rules')) {
      view.display(source.range, changed, 'error');
    } else if ('error' in reply && (reply.error === 'auth' || reply.error === 'quota')) {
      showAccountError(source, reply.error);
    } else {
      let reason = t('Translation failed.', '翻译失败。');
      if ('limit' in reply && 'storage' in reply.limit) {
        reason = t('Usage storage unavailable. Statistics may be incomplete. Try again later.',
          '用量存储异常，统计可能不完整。请稍后重试。');
      } else if ('limit' in reply && 'page' in reply.limit) {
        const { page, today } = reply.limit;
        const scope = page && today ? t('Page and daily limits', '单页和每日额度')
          : page ? t('Page limit', '单页额度') : t('Daily limit', '每日额度');
        reason = t(`${scope} would be exceeded. Check Usage and performance, then retry.`,
          `${scope}不足。请在「用量与性能」中查看额度后重试。`);
      }
      view.display(source.range, reason, 'error', () => {
        if (active || document.hidden || current !== source) return;
        if (!valid(source)) return close();
        start(source, selection);
      });
    }
  }

  function checkFocus() {
    // The new active element is committed after the blur event.
    setTimeout(() => {
      if (current && focusedFrame()) close();
    });
  }
  function enable() {
    window.addEventListener('blur', checkFocus);
    document.addEventListener('selectionchange', update);
    update();
  }
  function disable() {
    window.removeEventListener('blur', checkFocus);
    document.removeEventListener('selectionchange', update);
    close();
  }
  return { translate, close, stopAccount, revoke, enable, disable, checkRules: checkPendingRules, pending: () => !!pending };
}
