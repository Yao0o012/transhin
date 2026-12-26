import { accessRemoved } from '../models/profile';
import type { AccountStop } from '../models/availability';
import { createSelectionReader } from '../selection/reader';
import { checkRules } from '../translation/client';
import { ReadingTask } from '../translation/task';
import { progressChannel, samePageSelection, type PageChoice, type PageCommand, type PageStatus, type TaskAction } from '../translation/protocol';

function articleURL() {
  // A hash router can itself carry a section anchor, e.g. #/article/2#notes.
  const [base, fragment = ''] = location.href.split('#', 2);
  if (!fragment.startsWith('!') && !/[/?=]/.test(fragment.split(':~:')[0]!)) return base;
  // Some sites use paths as real fragment targets, e.g. id="notes/summary".
  let target = fragment;
  try {
    target = decodeURIComponent(fragment);
  } catch {
    // A literal percent sign can be part of an element ID.
  }
  if (document.getElementById(target) || document.getElementsByName(target).length) return base;
  return base + '#' + fragment;
}

export default defineUnlistedScript(() => {
  // Repeated injection in the same isolated world must not add a second listener.
  const scope = globalThis as typeof globalThis & { enableTranshin?: () => void };
  if (scope.enableTranshin) return scope.enableTranshin();

  let choice: PageChoice = {};
  let articleId = 0;
  let blocked = true;
  const selection = createSelectionReader(() => choice);
  // Re-enable only on a successful script injection. An open panel may poll
  // status after losing the progress connection, without a new invocation.
  scope.enableTranshin = () => {
    if (!blocked) return;
    blocked = false;
    selection.enable();
  };
  scope.enableTranshin();
  let task: ReadingTask | undefined;
  let popup: chrome.runtime.Port | undefined;
  function status(): PageStatus {
    return { articleId, choice, active: task?.selection };
  }
  function publish() {
    if (!task || !popup) return;
    try {
      popup.postMessage(task.progress);
    } catch {
      // Closing the popup can disconnect the port before onDisconnect arrives.
      popup = undefined;
    }
  }

  chrome.runtime.onConnect.addListener(port => {
    if (port.sender?.id !== chrome.runtime.id
      || port.sender.url !== chrome.runtime.getURL('popup.html')) return;
    if (port.name !== progressChannel(articleId)) {
      port.disconnect();
      return;
    }
    popup = port;
    port.onMessage.addListener((action: TaskAction) => {
      if (popup !== port) return;
      if (action === 'pause') task?.setPaused(true);
      if (action === 'resume') task?.setPaused(false);
      if (action === 'cancel') task?.cancel();
    });
    port.onDisconnect.addListener(() => {
      if (popup === port) popup = undefined;
    });
    publish();
  });

  function stopPage() {
    task?.restore();
    task = undefined;
  }
  function restore() {
    selection.close();
    stopPage();
  }
  function leaveArticle() {
    articleId++;
    restore();
    popup?.disconnect();
    popup = undefined;
  }
  function blockPage() {
    if (blocked) return;
    blocked = true;
    selection.disable();
    leaveArticle();
  }
  window.addEventListener('pagehide', leaveArticle);
  // Committed same-document navigations include pushState and replaceState.
  let article = articleURL();
  window.navigation.addEventListener('currententrychange', ({ from }) => {
    if (from.url === location.href) return;
    const next = articleURL();
    if (next === article) return;
    article = next;
    leaveArticle();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) task?.activate();
  });
  chrome.runtime.onMessage.addListener((message: PageCommand | AccountStop | { type: 'access.removed'; origins: string[] } | { type: 'activate' } | { type: 'rules.changed' } | { type: 'page.blocked' }, sender, reply) => {
    if (sender.id !== chrome.runtime.id) return;
    const background = sender.url === chrome.runtime.getURL('background.js');
    if (message.type === 'rules.changed') {
      if (!background || blocked) return;
      void selection.checkRules();
      const current = task;
      if (current) void checkRules(current.selection).then(valid => {
        if (task === current && !valid) current.stop('rules');
      });
      return;
    }
    if (message.type === 'page.blocked' || message.type === 'activate') {
      if (!background || blocked) return;
      if (message.type === 'page.blocked') return blockPage();
      const current = articleId;
      void chrome.runtime.sendMessage({ type: 'page.access' }).catch(() => false).then(allowed => {
        if (current !== articleId) return;
        if (allowed) task?.activate();
        else blockPage();
      });
      return;
    }
    if (message.type === 'access.removed') {
      if (!background) return;
      selection.revoke(message.origins);
      if (task && accessRemoved(task.selection.model.baseUrl, message.origins)) task.stop('permission');
      return;
    }
    if (message.type === 'account.stop') {
      if (!background) return;
      selection.stopAccount(message);
      const model = task?.selection.model;
      // Let the originating page count its own failed paragraph from the direct reply.
      if (!message.fromPage && model?.id === message.id && model.revision === message.revision) {
        task?.stop(message.code);
      }
      return;
    }
    if (!background && sender.url !== chrome.runtime.getURL('popup.html')) return;
    if (blocked) return;
    // A permission prompt can outlive the article even when documentId is unchanged.
    if (message.type === 'status' || message.articleId !== articleId) {
      reply(status());
      return;
    }
    if (message.type === 'translate-selection' && background) selection.translate(message.menuText);
    if (message.type === 'choose') choice = message.choice;
    if (message.type === 'retranslate' && task && !samePageSelection(task.selection, message.selection)) {
      stopPage();
    }
    if ((message.type === 'start' || message.type === 'retranslate') && !task) {
      const current = new ReadingTask(message.language, message.selection, publish);
      task = current;
      current.run().then(started => {
        if (!started && task === current) task = undefined;
        reply(status());
      }, () => {
        if (task === current) stopPage();
        reply(status());
      });
      return true;
    }
    if (message.type === 'restore') restore();
    reply(status());
  });
});
