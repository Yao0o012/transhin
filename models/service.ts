import { withTranslationSlot, type SlotOptions } from './concurrency';
import { UsageUnavailable, withUsage } from '../usage/service';
import { extensionPage } from '../extension-page';
import { checkAvailability, clearRestriction, recordFailure, restriction, watchSample } from './availability';
import { chat, listModels, ModelError } from './transport';
import { baseUrls } from './providers';
import { sameModel, isLoopback, normalizeBaseUrl, type Catalog, type Connection, type Draft, type ListResult, type ModelRequest, type ProbeResult, type Profile } from './profile';

export type StoredProfile = Required<Draft> & { revision: number };
type StoredModels = { profiles: StoredProfile[]; defaultId?: string };

export async function loadModels(): Promise<StoredModels> {
  await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  const { models } = await chrome.storage.local.get<{ models?: StoredModels }>('models');
  if (!models) return { profiles: [] };
  for (const profile of models.profiles) profile.revision ??= 0;
  return models;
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
  const previous = profiles.find(item => item.id === id);
  const profile = { id, name, modelId, revision: previous?.revision ?? 0, ...connection };
  if (previous && (previous.apiKey !== profile.apiKey || !sameModel(previous, profile))) profile.revision++;
  const next = await persist({
    profiles: draft.id ? profiles.map(item => item.id === id ? profile : item) : [...profiles, profile],
    defaultId: profiles.length ? defaultId : id,
  });
  if (previous && previous.revision !== profile.revision) {
    await clearRestriction(previous);
  }
  return next;
}

async function update(type: 'model.default' | 'model.delete', id: string) {
  const { profiles, defaultId } = await loadModels();
  const previous = profiles.find(profile => profile.id === id);
  if (!previous) return;
  if (type === 'model.default') return persist({ profiles, defaultId: id });
  await clearRestriction(previous);
  return persist({
    profiles: profiles.filter(profile => profile.id !== id),
    defaultId: id === defaultId ? undefined : defaultId,
  });
}

async function persist(next: StoredModels) {
  await chrome.storage.local.set({ models: next });
  return publicCatalog(next);
}

async function checkSavedConnection(stored: StoredProfile, repairing?: string) {
  await checkAvailability(stored, repairing);
  const { profiles } = await loadModels();
  if (!profiles.some(item => sameModel(item, stored))) throw new ModelError('changed');
}

async function list(draft: Connection): Promise<ListResult> {
  const { profiles } = await loadModels();
  const connection = resolveConnection(draft, profiles);
  if (!connection) return { error: 'invalid' };
  const saved = profiles.find(item => item.id === draft.id && item.provider === connection.provider
    && item.baseUrl === connection.baseUrl && item.apiKey === connection.apiKey);
  if (saved) {
    const block = await restriction(saved);
    if (block.waitUntil) return { error: 'rate' };
    if (block.stop) return { error: block.stop.code };
  }
  try {
    return { ids: await listModels(connection, saved && (() => checkSavedConnection(saved))) };
  } catch (error) {
    // Missing list permissions do not imply the account cannot translate.
    if (saved && error instanceof ModelError && error.code === 'rate') {
      await recordFailure(saved, error);
    }
    return { error: error instanceof ModelError ? error.code : 'network' };
  }
}

async function probe(profile: Profile, options: SlotOptions, incognito: boolean): Promise<ProbeResult> {
  const models = await loadModels();
  const stored = models.profiles.find(item => item.id === profile.id);
  if (!stored || !sameModel(stored, profile)) return { error: 'changed' };
  // A reader-initiated sample can check whether the account has been repaired.
  const block = await restriction(stored);
  if (block.waitUntil) return { error: 'rate' };
  const operation = watchSample(stored, block.stop?.token);
  const signal = options.signal ? AbortSignal.any([options.signal, operation.signal]) : operation.signal;
  return withTranslationSlot<ProbeResult>(stored, async ({ queued, modelRevisionKey, signal, submitted }) => {
    if (queued) {
      const current = await loadModels();
      if (!current.profiles.some(item => sameModel(item, stored))) return { error: 'changed' };
      const latest = await restriction(stored);
      if (latest.waitUntil) return { error: 'rate' };
      if (latest.stop && latest.stop.token !== block.stop?.token) return { error: latest.stop.code };
    }
    const messages = [
      { role: 'system' as const, content: 'Translate into Simplified Chinese. Return only the translation.' },
      { role: 'user' as const, content: 'Good morning.' },
    ];
    try {
      const text = await withUsage({ address: 'sample', incognito, messages, modelRevisionKey }, allocation => chat(stored, messages, {
        signal, submitted,
        beforeSend: () => checkSavedConnection(stored, block.stop?.token),
        ...allocation,
        report: tokens => allocation.report({ ...tokens, samples: 1 }),
      }));
      signal.throwIfAborted();
      if (typeof text !== 'string') return { error: 'dailyLimit' };
      if (block.stop) await clearRestriction(stored, block.stop.token);
      return { text };
    } catch (error) {
      if (error instanceof UsageUnavailable) return { error: 'usageStorage' };
      if (signal.reason instanceof ModelError) return { error: signal.reason.code };
      await recordFailure(stored, error);
      return { error: error instanceof ModelError ? error.code : 'network' };
    }
  }, { ...options, signal }).catch((error): ProbeResult => {
    if (error instanceof UsageUnavailable) return { error: 'usageStorage' };
    if (error instanceof ModelError) return { error: error.code };
    throw error;
  }).finally(operation.release);
}

type OptionsRequest = { type: 'model.test'; profile: Profile } | { type: 'model.list'; connection: Connection };

export async function handleModels(message: ModelRequest | OptionsRequest, sender: chrome.runtime.MessageSender, options: SlotOptions = {}) {
  const page = extensionPage(sender);
  if (!page) return;
  if (message.type === 'model.read') {
    return publicCatalog(await loadModels());
  }
  if (page !== 'options') return;
  if (message.type === 'model.test') {
    const incognito = sender.tab?.incognito ?? (await chrome.windows.getLastFocused()).incognito;
    return probe(message.profile, { ...options, documentId: sender.documentId }, incognito);
  }
  if (message.type === 'model.list') return list(message.connection);
  if (message.type === 'model.default' || message.type === 'model.delete') {
    const { type, id } = message;
    return navigator.locks.request('catalog', () => update(type, id));
  }
  if (message.type === 'model.save') {
    return navigator.locks.request('catalog', () => save(message.draft));
  }
}

// One connection per sample lets the options page display a queue update before the result.
export function handleSample(port: chrome.runtime.Port) {
  const sender = port.sender;
  if (!sender || extensionPage(sender) !== 'options') return port.disconnect();
  const controller = new AbortController();
  const { signal } = controller;
  port.onDisconnect.addListener(() => controller.abort());
  const receive = (profile: Profile) => {
    port.onMessage.removeListener(receive);
    handleModels({ type: 'model.test', profile }, sender, {
      signal, waiting: waiting => port.postMessage({ waiting }),
    }).catch(() => ({ error: 'invalid' })).then(result => {
      if (!signal.aborted) port.postMessage(result);
    });
  };
  port.onMessage.addListener(receive);
}
