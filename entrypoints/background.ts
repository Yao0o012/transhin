import { handleTranslation } from '../translation/service';
import { handleModels } from '../models/service';

export default defineBackground(() => {
  chrome.runtime.onConnect.addListener(handleTranslation);
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (typeof message?.type !== 'string' || !message.type.startsWith('model.')) return;
    handleModels(message, sender).then(reply, () => reply(null));
    return true;
  });
});
