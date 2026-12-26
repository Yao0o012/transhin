import { glossaryFor, type SavedGlossary } from '../glossary/service';
import { samePrompt, type PromptCatalog } from '../prompts/catalog';
import type { PageSelection } from './protocol';

export type RuleRefs = Pick<PageSelection, 'prompt' | 'target' | 'glossaryRevision'>;

type SavedRules = SavedGlossary & { promptCatalog?: PromptCatalog };

export function resolveRules({ prompt, target, glossaryRevision }: RuleRefs, saved: SavedRules) {
  const { revision, terms } = glossaryFor(target, saved);
  if (revision !== glossaryRevision) return;
  if (!prompt) return { terms };
  const entry = saved.promptCatalog?.prompts.find(item => samePrompt(item, prompt));
  if (entry?.body) return { terms, prompt: entry.body };
}

// Read references and their contents in one snapshot. Loading only versions
// is enough for pre-send, response and change checks.
export async function loadRules(refs: RuleRefs, includeTerms = true) {
  await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  const keys: (keyof SavedRules)[] = ['glossaryRevisions'];
  if (includeTerms) keys.push('glossary');
  if (refs.prompt) keys.push('promptCatalog');
  return resolveRules(refs, await chrome.storage.local.get<SavedRules>(keys));
}

export async function currentRules(refs: RuleRefs) {
  return !!await loadRules(refs, false);
}

// Invalidate paused and idle tasks too. Never broadcast a catalog to tabs.
export async function notifyRuleChange() {
  for (const tab of await chrome.tabs.query({})) {
    if (tab.id === undefined) continue;
    void chrome.tabs.sendMessage(tab.id, { type: 'rules.changed' }, { frameId: 0 }).catch(() => {});
  }
}
