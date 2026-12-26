import { modelRef } from '../models/profile';
import { loadModels } from '../models/service';
import { loadPreferences } from '../preferences';
import type { PageChoice } from '../translation/protocol';

// Resolve once for this operation. The translation port rechecks the exact revision.
export async function resolveSelection(choice: PageChoice) {
  const [preferences, catalog] = await Promise.all([loadPreferences(), loadModels()]);
  if (!preferences) return;
  const id = choice.profileId ?? catalog.defaultId;
  const profile = catalog.profiles.find(item => item.id === id);
  const target = choice.target ?? preferences.target;
  return {
    language: preferences.language,
    theme: preferences.theme,
    selection: profile && { model: modelRef(profile), target },
  };
}

export type SelectionSettings = Awaited<ReturnType<typeof resolveSelection>>;
