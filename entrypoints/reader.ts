import type { verifyPage } from '../translation/commands';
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
  let usageArticleId = articleId;
  let blocked = true;
  const selection = createSelectionReader(() => choice, watchAccess);
  let checking = false;

  // Chrome can block a site without an onRemoved event or disconnecting
  // the reader. Probe only while work is outstanding, including backoff.
  function watchAccess() {
    if (checking || blocked) return;
    checking = true;
    window.setTimeout(async () => {
      const progress = task?.progress;
      if (selection.pending() || (progress && progress.phase !== 'cancelled'
        && (progress.pending || progress.stabilizing || progress.waiting))) {
        await checkAccess(false);
        checking = false;
        watchAccess();
      } else checking = false;
    }, 1000);
  }

  async function checkAccess(activate: boolean) {
    const current = articleId;
    const probe = () => chrome.runtime.sendMessage({ type: 'page.access' }).catch(() => undefined);
    let allowed = await probe();
    // A worker restart can close the message channel while activating a tab.
    // Retry only a missing reply. A denial always disables this reader.
    if (allowed == null && current === articleId) {
      await new Promise(resolve => setTimeout(resolve, 250));
      if (current !== articleId) return;
      allowed = await probe();
    }
    if (current !== articleId) return;
    if (allowed !== true) blockPage();
    else if (activate) task?.activate();
  }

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
    return { articleId, usageArticleId, choice, active: task?.selection };
  }
  function publish() {
    watchAccess();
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
    if (chrome.runtime.id) void chrome.runtime.sendMessage({ type: 'usage.leave', articleId: usageArticleId }).catch(() => {});
    expireCommands();
    usageArticleId = articleId;
  }
  function expireCommands() {
    articleId++;
    restore();
    popup?.disconnect();
    popup = undefined;
  }
  function blockPage() {
    if (blocked) return;
    blocked = true;
    selection.disable();
    expireCommands();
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
      if (current) void checkRules(current.selection).then(status => {
        if (task === current && status !== 'valid') current.stop(status);
      });
      return;
    }
    if (message.type === 'page.blocked' || message.type === 'activate') {
      if (!background || blocked) return;
      if (message.type === 'page.blocked') return blockPage();
      void checkAccess(true);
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
    if (message.type === 'start' || message.type === 'retranslate') {
      // Do not discard a running task until the choices that were confirmed
      // before Chrome's permission prompt are still valid for this article.
      const requested = choice;
      const previous = task;
      const approval: ReturnType<typeof verifyPage> = chrome.runtime.sendMessage({
        type: 'page.verify', choice, selection: message.selection,
      });
      approval.then(async verdict => {
        if (message.articleId !== articleId || blocked) return reply(status());
        if (verdict !== 'confirmed') {
          if (verdict === 'page') blockPage();
          return reply({ ...status(), refused: verdict ?? 'page' });
        }
        if (requested !== choice || task !== previous) return reply({ ...status(), refused: 'changed' });
        if (message.type === 'retranslate' && task && !samePageSelection(task.selection, message.selection)) {
          stopPage();
        }
        if (!task) {
          const current = new ReadingTask(message.language, message.selection, publish, articleId);
          task = current;
          try {
            if (!await current.run() && task === current) task = undefined;
          } catch {
            if (task === current) stopPage();
          }
        }
        reply(status());
      }, () => reply({ ...status(), refused: 'page' }));
      return true;
    }
    if (message.type === 'restore') restore();
    reply(status());
  });
});
