import { duplicateName, samePrompt, type PromptCatalog, type PromptChoices, type PromptRef, type PromptRequest } from './catalog';

async function loadPrompts() {
  await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  const { promptCatalog } = await chrome.storage.local.get<{ promptCatalog?: PromptCatalog }>('promptCatalog');
  return promptCatalog ?? { prompts: [] };
}

export async function loadPromptChoices(): Promise<PromptChoices> {
  const { prompts, defaultId } = await loadPrompts();
  const choices = prompts.map(({ id, name, revision }) => ({ id, name, revision }));
  const prompt = choices.find(item => item.id === defaultId);
  if (defaultId !== undefined && !prompt) throw new Error('Missing default prompt');
  return { prompt, choices };
}

export async function promptBody(ref: PromptRef) {
  const { prompts } = await loadPrompts();
  return prompts.find(prompt => samePrompt(prompt, ref))?.body;
}

export async function handlePrompts(message: PromptRequest | { type: 'prompt.summary'; includeChoices?: boolean }, sender: chrome.runtime.MessageSender) {
  if (sender.id !== chrome.runtime.id || (sender.frameId ?? 0) !== 0) return;
  const page = sender.url?.split(/[?#]/)[0];
  if (message.type === 'prompt.summary' && (page === chrome.runtime.getURL('popup.html') || page === chrome.runtime.getURL('options.html'))) {
    const summary = await loadPromptChoices();
    return message.includeChoices === true ? summary : { prompt: summary.prompt };
  }
  if (page !== chrome.runtime.getURL('options.html')) return;
  if (message.type === 'prompt.read') return loadPrompts();
  if (message.type !== 'prompt.save' && message.type !== 'prompt.delete' && message.type !== 'prompt.default') return;
  return navigator.locks.request('prompts', async () => {
    const catalog = await loadPrompts();
    const { previous } = message;
    const current = catalog.prompts.find(prompt => prompt.id === previous?.id);
    if (previous !== undefined && (!current || current.version !== previous.version)) {
      return { ...catalog, error: 'stale' };
    }
    if (message.type === 'prompt.default') {
      if (!current || message.defaultId !== catalog.defaultId) return { ...catalog, error: 'stale' };
      if (current.id === catalog.defaultId) delete catalog.defaultId;
      else catalog.defaultId = current.id;
    } else if (message.type === 'prompt.delete') {
      if (!current || message.wasDefault !== (current.id === catalog.defaultId)) return { ...catalog, error: 'stale' };
      catalog.prompts = catalog.prompts.filter(item => item.id !== current.id);
      if (message.wasDefault) delete catalog.defaultId;
    } else {
      const name = message.draft.name.trim().normalize('NFC');
      const body = message.draft.body.trim();
      if (!name || !body) return;
      if (duplicateName(catalog.prompts, name, previous)) return { ...catalog, error: 'duplicate' };
      if (current) {
        if (current.body !== body) current.revision++;
        current.version++;
        current.name = name;
        current.body = body;
      } else {
        catalog.prompts.push({ id: crypto.randomUUID(), name, body, revision: 1, version: 1 });
      }
    }
    await chrome.storage.local.set({ promptCatalog: catalog });
    return catalog;
  });
}
