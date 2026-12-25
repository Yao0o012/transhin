import { chat, ModelError } from './transport';
import { isLoopback, normalizeBaseUrl, type Catalog, type Draft, type ModelRequest, type ProbeResult, type Profile } from './profile';

export type StoredProfile = Required<Draft>;
type StoredModels = { profiles: StoredProfile[]; defaultId?: string };

export async function loadModels(): Promise<StoredModels> {
  await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  const { models } = await chrome.storage.local.get<{ models?: StoredModels }>('models');
  return models ?? { profiles: [] };
}

function publicCatalog({ profiles, defaultId }: StoredModels): Catalog {
  return {
    profiles: profiles.map(({ apiKey, ...profile }) => ({ ...profile, hasKey: !!apiKey })),
    defaultId,
  };
}

async function save(draft: Draft) {
  const { profiles, defaultId } = await loadModels();
  const previous = profiles.find(item => item.id === draft.id);
  if (draft.id && !previous) return;
  const baseUrl = normalizeBaseUrl(draft.baseUrl);
  const keepKey = previous?.baseUrl === baseUrl && previous?.provider === draft.provider;
  const apiKey = draft.apiKey.trim() || (keepKey ? previous.apiKey : '');
  const name = draft.name.trim();
  const modelId = draft.modelId.trim();
  if (draft.provider !== 'custom' || !baseUrl || !name || !modelId || /\s/.test(apiKey)) return;
  if (!apiKey && !isLoopback(new URL(baseUrl))) return;

  const id = previous?.id ?? crypto.randomUUID();
  const profile = { id, provider: draft.provider, name, baseUrl, modelId, apiKey };
  return persist({
    profiles: previous ? profiles.map(item => item.id === id ? profile : item) : [...profiles, profile],
    defaultId: profiles.length ? defaultId : id,
  });
}

async function update(type: 'model.default' | 'model.delete', id: string) {
  const { profiles, defaultId } = await loadModels();
  if (!profiles.some(profile => profile.id === id)) return;
  if (type === 'model.default') return persist({ profiles, defaultId: id });
  return persist({
    profiles: profiles.filter(profile => profile.id !== id),
    defaultId: id === defaultId ? undefined : defaultId,
  });
}

async function persist(next: StoredModels) {
  await chrome.storage.local.set({ models: next });
  return publicCatalog(next);
}

async function probe(profile: Profile): Promise<ProbeResult> {
  const models = await loadModels();
  const stored = models.profiles.find(item => item.id === profile.id);
  if (!stored || stored.baseUrl !== profile.baseUrl || stored.modelId !== profile.modelId) {
    return { error: 'invalid' };
  }
  try {
    const text = await chat(stored, [
      { role: 'system', content: 'Translate into Simplified Chinese. Return only the translation.' },
      { role: 'user', content: 'Good morning.' },
    ]);
    return { text };
  } catch (error) {
    return { error: error instanceof ModelError ? error.code : 'network' };
  }
}

export async function handleModels(message: ModelRequest | { type: 'model.test'; profile: Profile }, sender: chrome.runtime.MessageSender) {
  if (sender.id !== chrome.runtime.id || !sender.url || (sender.frameId ?? 0) !== 0) return;
  const page = sender.url.split(/[?#]/)[0];
  const options = page === chrome.runtime.getURL('options.html');
  if (message.type === 'model.read' && (options || page === chrome.runtime.getURL('popup.html'))) {
    return publicCatalog(await loadModels());
  }
  if (options && message.type === 'model.test') return probe(message.profile);
  if (options && (message.type === 'model.default' || message.type === 'model.delete')) {
    return update(message.type, message.id);
  }
  if (options && message.type === 'model.save') return save(message.draft);
}
