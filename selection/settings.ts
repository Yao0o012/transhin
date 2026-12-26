import { applicableTerms } from '../glossary/service';
import { modelRef } from '../models/profile';
import { loadModels } from '../models/service';
import { loadPreferences, selectionChoice } from '../preferences';
import { loadPromptChoices } from '../prompts/service';
import { pageRules, type PageChoice } from '../translation/protocol';

// Resolve once for this operation. The translation port rechecks the exact revision.
export async function resolveSelection(choice: PageChoice, direct: boolean) {
  const [preferences, catalog] = await Promise.all([loadPreferences(), loadModels()]);
  if (!preferences) return;
  const { id, target } = selectionChoice(preferences, catalog.defaultId, choice);
  const profile = catalog.profiles.find(item => item.id === id);
  const { revision: glossaryRevision } = await applicableTerms(target);
  const shared = preferences.selectionProfileId === '';
  const rules = direct && (shared
    ? pageRules(choice, preferences.defaultStyle.id, await loadPromptChoices())
    : { style: choice.style ?? preferences.defaultStyle.id });
  return {
    language: preferences.language,
    theme: preferences.theme,
    selection: profile && { model: modelRef(profile), target, glossaryRevision, rules: rules ? { ...rules, shared } : undefined },
  };
}

export type SelectionSettings = Awaited<ReturnType<typeof resolveSelection>>;
