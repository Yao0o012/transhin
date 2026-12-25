import { clearRestriction, recordFailure, restriction } from './availability';
import { chat, listModels, ModelError } from './transport';
import { baseUrls } from './providers';
import { isLoopback, normalizeBaseUrl, type Catalog, type Connection, type Draft, type ListResult, type ModelRequest, type ProbeResult, type Profile } from './profile';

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

function resolveConnection(draft: Connection, profiles: StoredProfile[]) {
  const previous = profiles.find(item => item.id === draft.id);
  if (draft.id !== undefined && !previous) return;
  const baseUrl = normalizeBaseUrl(draft.baseUrl);
  const keepKey = previous?.baseUrl === baseUrl && previous?.provider === draft.provider;
  const apiKey = draft.apiKey.trim() || (keepKey ? previous.apiKey : '');
  if (!Object.hasOwn(baseUrls, draft.provider) || !baseUrl || /\s/.test(apiKey)) return;
  if (!apiKey && !isLoopback(new URL(baseUrl))) return;
  return { baseUrl, apiKey, provider: draft.provider };
}

async function save(draft: Draft) {
  const { profiles, defaultId } = await loadModels();
  const connection = resolveConnection(draft, profiles);
  const name = draft.name.trim();
  const modelId = draft.modelId.trim();
  if (!connection || !name || !modelId) return;

  const id = draft.id ?? crypto.randomUUID();
  const profile = { id, name, modelId, ...connection };
  const next = await persist({
    profiles: draft.id ? profiles.map(item => item.id === id ? profile : item) : [...profiles, profile],
    defaultId: profiles.length ? defaultId : id,
  });
  const previous = profiles.find(item => item.id === id);
  if (previous && (previous.apiKey !== profile.apiKey || previous.baseUrl !== profile.baseUrl || previous.modelId !== modelId)) {
    await clearRestriction(id);
  }
  return next;
}

async function update(type: 'model.default' | 'model.delete', id: string) {
  const { profiles, defaultId } = await loadModels();
  if (!profiles.some(profile => profile.id === id)) return;
  if (type === 'model.default') return persist({ profiles, defaultId: id });
  await clearRestriction(id);
  return persist({
    profiles: profiles.filter(profile => profile.id !== id),
    defaultId: id === defaultId ? undefined : defaultId,
  });
}

async function persist(next: StoredModels) {
  await chrome.storage.local.set({ models: next });
  return publicCatalog(next);
}

async function list(draft: Connection): Promise<ListResult> {
  const connection = resolveConnection(draft, (await loadModels()).profiles);
  if (!connection) return { error: 'invalid' };
  try {
    return { ids: await listModels(connection) };
  } catch (error) {
    return { error: error instanceof ModelError ? error.code : 'network' };
  }
}

async function probe(profile: Profile): Promise<ProbeResult> {
  const models = await loadModels();
  const stored = models.profiles.find(item => item.id === profile.id);
  if (!stored || stored.baseUrl !== profile.baseUrl || stored.provider !== profile.provider || stored.modelId !== profile.modelId) {
    return { error: 'invalid' };
  }
  // A reader-initiated sample can check whether the account has been repaired.
  const block = await restriction(stored.id);
  if (block && 'waitUntil' in block) return { error: 'rate' };
  try {
    const text = await chat(stored, [
      { role: 'system', content: 'Translate into Simplified Chinese. Return only the translation.' },
      { role: 'user', content: 'Good morning.' },
    ]);
    if (block) await clearRestriction(stored.id);
    return { text };
  } catch (error) {
    await recordFailure(stored.id, error);
    return { error: error instanceof ModelError ? error.code : 'network' };
  }
}

type OptionsRequest = { type: 'model.test'; profile: Profile } | { type: 'model.list'; connection: Connection };

export async function handleModels(message: ModelRequest | OptionsRequest, sender: chrome.runtime.MessageSender) {
  if (sender.id !== chrome.runtime.id || !sender.url || (sender.frameId ?? 0) !== 0) return;
  const page = sender.url.split(/[?#]/)[0];
  const options = page === chrome.runtime.getURL('options.html');
  if (message.type === 'model.read' && (options || page === chrome.runtime.getURL('popup.html'))) {
    return publicCatalog(await loadModels());
  }
  if (options && message.type === 'model.test') return probe(message.profile);
  if (options && message.type === 'model.list') return list(message.connection);
  if (options && (message.type === 'model.default' || message.type === 'model.delete')) {
    return update(message.type, message.id);
  }
  if (options && message.type === 'model.save') return save(message.draft);
}
