import { closeTab, leaveArticle, readUsage, reportPageUsage, updatePrivateWindows, updateTokenLimits } from '../usage/service';
import { loadConcurrency } from '../models/concurrency-limits';
import { loadBatchLimits } from '../translation/batch';
import { checkSnapshot, notifyRuleChange } from '../translation/rules';
import { handlePrompts } from '../prompts/service';
import { handleCache } from '../cache/service';
import { handleGlossary } from '../glossary/service';
import { showCommandPanel, togglePage, translateSelection, verifyPage } from '../translation/commands';
import { resolveSelection } from '../selection/settings';
import { handleTranslation, hasPageAccess, isReader } from '../translation/service';
import { updateConcurrency } from '../models/concurrency';
import { handleModels, handleSample } from '../models/service';
import { loadPreferences } from '../preferences';

const menuId = 'translate-selection';

async function menuTitle() {
  const preferences = await loadPreferences();
  const language = preferences?.language ?? navigator.language;
  return /^zh(?:-|$)/i.test(language) ? '翻译选中文本' : 'Translate selected text';
}

// Wakes only existing readers. Each one checks access and its own task state.
function activate(tabId: number) {
  void chrome.tabs.sendMessage(tabId, { type: 'activate' }, { frameId: 0 }).catch(() => {});
}

export default defineBackground(() => {
  // Chrome persists the item across service worker restarts.
  chrome.runtime.onInstalled.addListener(async () => {
    await chrome.contextMenus.removeAll();
    chrome.contextMenus.create({ id: menuId, contexts: ['selection'], title: await menuTitle() });
  });
  async function refreshMenu() {
    await chrome.contextMenus.update(menuId, { title: await menuTitle() });
  }
  chrome.runtime.onStartup.addListener(refreshMenu);
  chrome.storage.local.onChanged.addListener(changes => {
    updateTokenLimits(changes);
    if (updateConcurrency(changes)) {
      void chrome.tabs.query({ active: true }).then(tabs => {
        for (const tab of tabs) if (tab.id !== undefined) activate(tab.id);
      });
    }
    if (changes.models || changes.selectionProfileId || changes.promptCatalog || changes.glossaryRevisions) void notifyRuleChange();
    if (changes.interfaceLanguage) void refreshMenu();
  });
  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId !== menuId || info.frameId || info.editable || !info.selectionText?.trim()) return;
    if (info.pageUrl && tab?.url && info.pageUrl !== tab.url) return;
    void translateSelection(tab, info.selectionText).catch(() => showCommandPanel(tab));
  });
  chrome.commands.onCommand.addListener((command, tab) => {
    if (command === 'toggle-page') void togglePage(tab).catch(() => showCommandPanel(tab));
    if (command === 'translate-selection') void translateSelection(tab).catch(() => showCommandPanel(tab));
  });
  chrome.runtime.onConnect.addListener(port => {
    if (port.name === 'model.test') handleSample(port);
    else handleTranslation(port);
  });
  // A new grant must never revive a waiting, paused or in-flight operation.
  chrome.permissions.onRemoved.addListener(async ({ origins }) => {
    if (!origins?.length) return;
    for (const tab of await chrome.tabs.query({})) {
      if (tab.id === undefined) continue;
      void chrome.tabs.sendMessage(tab.id, { type: 'access.removed', origins }, { frameId: 0 }).catch(() => {});
    }
  });
  chrome.tabs.onRemoved.addListener(tabId => { void closeTab(tabId); });
  chrome.windows.onCreated.addListener(window => {
    if (window.incognito && window.id !== undefined) void updatePrivateWindows(window.id, true);
  });
  chrome.windows.onRemoved.addListener(id => { void updatePrivateWindows(id, false); });
  chrome.tabs.onActivated.addListener(({ tabId }) => activate(tabId));
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (typeof message?.type === 'string' && message.type.startsWith('prompt.')) {
      handlePrompts(message, sender).then(reply, () => reply(null));
      return true;
    }
    if (typeof message?.type === 'string' && message.type.startsWith('glossary.')) {
      handleGlossary(message, sender).then(reply, () => reply(null));
      return true;
    }
    if (typeof message?.type === 'string' && message.type.startsWith('cache.')) {
      handleCache(message, sender).then(reply, () => reply(null));
      return true;
    }
    if (message?.type === 'usage.reused' && isReader(sender) && Number.isSafeInteger(message.articleId)
      && Number.isSafeInteger(message.paragraphs) && message.paragraphs > 0) {
      const address = { tabId: sender.tab.id, documentId: sender.documentId };
      reportPageUsage(address, sender.tab.incognito, message.articleId)
        .then(report => report({ paragraphs: message.paragraphs })).then(() => reply(true), () => reply(false));
      return true;
    }
    if (message?.type === 'usage.leave' && isReader(sender) && Number.isSafeInteger(message.articleId)) {
      leaveArticle({ tabId: sender.tab.id, documentId: sender.documentId, articleId: message.articleId })
        .then(() => reply(true), () => reply(false));
      return true;
    }
    if (message?.type === 'usage.read') {
      readUsage(sender, message.address, message.windowId).then(reply, () => reply(null));
      return true;
    }
    if (message?.type === 'batch.limits' && isReader(sender)) {
      Promise.all([loadBatchLimits(), loadConcurrency()])
        .then(([limits, concurrency]) => reply({ ...limits, concurrency }), () => reply(null));
      return true;
    }
    if (message?.type === 'rules.check' && isReader(sender)) {
      checkSnapshot(message).then(reply, () => reply('rules'));
      return true;
    }
    if (message?.type === 'page.access' && isReader(sender)) {
      hasPageAccess(sender).then(reply);
      return true;
    }
    if (message?.type === 'page.verify' && isReader(sender)) {
      verifyPage(sender, message.choice, message.selection).then(reply, () => reply('page'));
      return true;
    }
    if (message?.type === 'selection.settings' && isReader(sender)) {
      resolveSelection(message.choice, message.direct === true).then(reply, () => reply(null));
      return true;
    }
    if (typeof message?.type !== 'string' || !message.type.startsWith('model.')) return;
    handleModels(message, sender).then(reply, () => reply(null));
    return true;
  });
});
