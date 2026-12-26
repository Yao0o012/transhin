import { applicableTerms } from '../glossary/service';
import { loadPromptChoices } from '../prompts/service';
import { accessFor, modelRef } from '../models/profile';
import { loadModels } from '../models/service';
import { loadPreferences } from '../preferences';
import { connectReader, send } from './reader';
import { pageRules } from './protocol';

export async function translateSelection(tab: chrome.tabs.Tab | undefined, menuText?: string) {
  const { address, status } = await connectReader(tab);
  await send(address, { type: 'translate-selection', articleId: status.articleId, menuText });
}

export async function togglePage(tab: chrome.tabs.Tab | undefined) {
  const { address, status } = await connectReader(tab);
  // Restoration must remain available after a model is changed, removed or revoked.
  if (status.active) {
    await send(address, { type: 'restore', articleId: status.articleId });
    return;
  }
  const [preferences, { profiles, defaultId }, prompts] = await Promise.all([
    loadPreferences(), loadModels(), loadPromptChoices(),
  ]);
  const model = profiles.find(profile => profile.id === (status.choice.profileId ?? defaultId));
  const rules = preferences && pageRules(status.choice, preferences.defaultStyle.id, prompts);
  if (!preferences || !model || !rules || !await chrome.permissions.contains(accessFor(model.baseUrl))) {
    return showCommandPanel(tab);
  }
  const target = status.choice.target ?? preferences.target;
  const { revision: glossaryRevision } = await applicableTerms(target);
  const selection = { model: modelRef(model), target, glossaryRevision, ...rules };
  await send(address, { type: 'start', articleId: status.articleId, selection, language: preferences.language });
}

// Only surface guidance in the originating tab. Never replay the command after repair.
export async function showCommandPanel(tab: chrome.tabs.Tab | undefined) {
  if (tab?.id == null) return;
  const current = await chrome.tabs.get(tab.id).catch(() => undefined);
  if (current?.active && current.url === tab.url && current.windowId === tab.windowId) {
    await chrome.action.openPopup({ windowId: tab.windowId }).catch(() => {});
  }
}
