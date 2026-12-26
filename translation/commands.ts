import { applicableTerms } from '../glossary/service';
import { loadPromptChoices } from '../prompts/service';
import { accessFor, modelRef } from '../models/profile';
import { loadModels } from '../models/service';
import { loadPreferences } from '../preferences';
import { connectReader, send } from './reader';
import { hasPageAccess, type Reader } from './service';
import { pageRules, samePageSelection, type PageChoice, type PageSelection, type PageStatus } from './protocol';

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
  const resolved = await resolvePage(status.choice);
  if (!resolved || !await chrome.permissions.contains(accessFor(resolved.selection.model.baseUrl))) {
    return showCommandPanel(tab);
  }
  const result = await send(address, { type: 'start', articleId: status.articleId, ...resolved });
  if (result.refused) return showCommandPanel(tab);
}

async function resolvePage(choice: PageChoice) {
  const [preferences, { profiles, defaultId }, prompts] = await Promise.all([
    loadPreferences(), loadModels(), loadPromptChoices(),
  ]);
  const model = profiles.find(profile => profile.id === (choice.profileId ?? defaultId));
  const rules = preferences && pageRules(choice, preferences.defaultStyle.id, prompts);
  if (!preferences || !model || !rules) {
    return;
  }
  const target = choice.target ?? preferences.target;
  const { revision: glossaryRevision } = await applicableTerms(target);
  const selection = { model: modelRef(model), target, glossaryRevision, ...rules };
  return { selection, language: preferences.language };
}

// Called by the original document after Chrome returns from service consent.
// Recheck the effective selection before replacing an existing reading task.
export async function verifyPage(sender: Reader, choice: PageChoice, expected: PageSelection):
  Promise<'confirmed' | NonNullable<PageStatus['refused']>> {
  if (!await hasPageAccess(sender)) return 'page';
  const [current, tab] = await Promise.all([resolvePage(choice), chrome.tabs.get(sender.tab.id)]);
  if (!tab.active || !current || !samePageSelection(expected, current.selection)) return 'changed';
  return await chrome.permissions.contains(accessFor(expected.model.baseUrl)) ? 'confirmed' : 'permission';
}

// Only surface guidance in the originating tab. Never replay the command after repair.
export async function showCommandPanel(tab: chrome.tabs.Tab | undefined) {
  if (tab?.id == null) return;
  const current = await chrome.tabs.get(tab.id).catch(() => undefined);
  if (current?.active && current.url === tab.url && current.windowId === tab.windowId) {
    await chrome.action.openPopup({ windowId: tab.windowId }).catch(() => {});
  }
}
