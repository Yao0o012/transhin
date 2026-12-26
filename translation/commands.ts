import { modelRef } from '../models/profile';
import { loadModels } from '../models/service';
import { loadPreferences } from '../preferences';
import { connectReader, send } from './reader';

export async function togglePage(tab: chrome.tabs.Tab | undefined) {
  const { address, status } = await connectReader(tab);
  // Restoration must remain available after a model is changed, removed or revoked.
  if (status.active) {
    await send(address, { type: 'restore', articleId: status.articleId });
    return;
  }
  const [preferences, { profiles, defaultId }] = await Promise.all([loadPreferences(), loadModels()]);
  const model = profiles.find(profile => profile.id === (status.choice.profileId ?? defaultId));
  if (!preferences || !model) return;
  const selection = { model: modelRef(model), target: status.choice.target ?? preferences.target };
  await send(address, { type: 'start', articleId: status.articleId, selection, language: preferences.language });
}
