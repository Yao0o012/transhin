import { handleTranslation } from '../translation/service';
import { handleModels } from '../models/service';

export default defineBackground(() => {
  chrome.runtime.onConnect.addListener(handleTranslation);
  chrome.tabs.onActivated.addListener(({ tabId }) => {
    // Wakes an inactive reader, if this tab has one. Never inject on activation.
    void chrome.tabs.sendMessage(tabId, { type: 'activate' }, { frameId: 0 }).catch(() => {});
  });
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (typeof message?.type !== 'string' || !message.type.startsWith('model.')) return;
    handleModels(message, sender).then(reply, () => reply(null));
    return true;
  });
});
