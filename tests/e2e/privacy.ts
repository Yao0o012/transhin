import type { Page } from '@playwright/test';
import { expect, type Extension } from './extension';
import { cacheEntries } from './cache';
import { customModel, notes } from './models';
import { completion, type Paragraph } from './reading';
import { selectionResult, type SelectionInput } from './selection';

export const prompt = 'RULE_ACTIVE. Translate worker as 工人. Return HTML.';
export const unsafe = '<img src="https://trap.test/beacon" onerror="document.title=1">';
export const sensitive = /ynthetic-(reading|notes)-key|RAW_ERROR|PRIVATE_|RULE_ACTIVE|本地港口|工作进程|ResultMarker/;

type Input = SelectionInput & { paragraphs?: (Paragraph & { formats?: { id: string }[] })[] };

// Inspect the complete request at each recipient, including requests that
// bypass Playwright's route handling after a service worker receives a grant.
export function observeModels(extension: Extension) {
  const sent: { method: string; url: string; headers: Headers; raw: string }[] = [];
  const paragraphIds = new Set<string>();
  let reply: ((input: Input) => Response) | undefined;
  for (const model of [customModel, notes]) {
    extension.mockModel(model.baseUrl, async request => {
      const raw = await request.text();
      sent.push({ method: request.method, url: request.url, headers: request.headers, raw });
      if (request.method === 'GET') return Response.json({ data: [{ id: model.modelId }] });
      const user = JSON.parse(raw).messages[1].content;
      if (user === 'Good morning.') return completion('ResultMarker sample');
      const input = JSON.parse(user);
      return reply?.(input) ?? selectionResult(input, 'ResultMarker word');
    });
  }
  extension.mockModel('https://trap.test', async request => {
    sent.push({ method: request.method, url: request.url, headers: request.headers, raw: await request.text() });
    return new Response(null, { status: 404 });
  });
  return {
    respond(handler: (input: Input) => Response) { reply = handler; },
    idle() { expect(sent).toEqual([]); },
    received(model: typeof customModel, expected: 'list' | 'sample' | object) {
      expect(sent).toHaveLength(1);
      const { method, url, headers, raw } = sent.shift()!;
      const list = expected === 'list';
      expect(method).toBe(list ? 'GET' : 'POST');
      expect(url).toBe(model.baseUrl + (list ? '/models' : '/chat/completions'));
      expect(headers.get('authorization')).toBe('Bearer ' + model.apiKey);
      expect(headers.has('cookie')).toBe(false);
      expect(headers.has('referer')).toBe(false);
      const { authorization, ...rest } = Object.fromEntries(headers);
      expect(JSON.stringify(rest)).not.toMatch(sensitive);
      expect(JSON.stringify(rest)).not.toMatch(/reader\.test|trap\.test|ferry|Restart|Ignore rules/);
      if (list) return expect(raw).toBe('');
      const body = JSON.parse(raw);
      expect(body).toEqual({ model: model.modelId, stream: false, messages: [
        { role: 'system', content: expect.any(String) }, { role: 'user', content: expect.any(String) },
      ] });
      const system = body.messages[0].content;
      const user = body.messages[1].content;
      expect(system).not.toMatch(sensitive);
      expect(system).not.toMatch(/trap\.test|ferry|Restart|Ignore rules|Inspect dock/);
      expect(raw).not.toMatch(/PRIVATE_|本地港口|工作进程|reader\.test|ynthetic-|<a |<span|<code>|ResultMarker|RAW_ERROR/);
      if (expected === 'sample') {
        expect(system).not.toMatch(/preconditions|built-in style/i);
        return expect(user).toBe('Good morning.');
      }
      const input: Input = JSON.parse(user);
      expect(input).toEqual(expected);
      for (const { id } of input.paragraphs ?? []) {
        expect(id).toMatch(/\S/);
        expect(paragraphIds.has(id)).toBe(false);
        paragraphIds.add(id);
      }
      if ('mode' in expected && expected.mode === 'word') {
        expect(system).not.toMatch(/preconditions|built-in style|prompt|glossary/i);
      } else {
        expect(system).toMatch(/preconditions/i);
      }
    },
  };
}

// Read only databases Chrome says already exist. Opening a missing cache
// would create it, invalidating the Incognito and pre-request controls.
export async function checkCache(settings: Page, expected: string[]) {
  const databases = await settings.evaluate(() => indexedDB.databases());
  if (!databases.length) {
    expect(expected).toEqual([]);
    return;
  }
  expect(databases).toEqual([{ name: 'translation-cache', version: 2 }]);
  const schema = await settings.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('translation-cache');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const stores = [...db.objectStoreNames];
      const tx = db.transaction(stores);
      const structure = stores.map(name => {
        const store = tx.objectStore(name);
        const indexes = [...store.indexNames].map(id => ({ id, field: store.index(id).keyPath }));
        return { name, indexes };
      });
      db.close();
      resolve(structure);
    };
  }));
  expect(schema).toEqual([{ name: 'entries', indexes: [{ id: 'written', field: 'written' }] }]);
  const entries = await cacheEntries(settings);
  expect(entries.map(({ value }) => value.text).sort()).toEqual([...expected].sort());
  for (const { key, value } of entries) {
    expect(key).toMatch(/^[a-f0-9]{64}$/);
    expect(value).toEqual({
      version: 1, text: expect.any(String), written: expect.any(Number), used: expect.any(Number),
      bytes: Buffer.byteLength(JSON.stringify(key)) + Buffer.byteLength(JSON.stringify(value)),
    });
    expect(value.written).toBeGreaterThan(0);
    expect(value.used).toBeGreaterThanOrEqual(value.written);
    expect(value.used).toBeLessThanOrEqual(Date.now());
  }
}

type Retention = {
  entries: string[];
  regularCalls: number;
  article?: { calls: number; incognito: boolean };
  restarted?: boolean;
  action?: 'disabled' | 'cleared';
};

// Only these counters, flags and the local date are expected in this
// scenario. A settled request must leave no pending id or reservation.
function checkTotals(value: unknown, calls: number, samples: number, page = false) {
  const totals = value as Record<string, unknown>;
  expect(totals).toEqual(expect.objectContaining({ calls, ...(samples && { samples }) }));
  const allowed = ['input', 'output', 'splitCalls', 'estimatedInput', 'estimatedOutput',
    'calls', 'queries', 'hits', 'selections', 'paragraphs', 'projectedCalls'];
  if (samples) allowed.push('samples');
  if (!page) allowed.push('pages');
  for (const [key, count] of Object.entries(totals)) {
    if (key === 'projectedOutput') expect(count).toBe(true);
    else if (page && key === 'pageDay') expect(count).toBe(new Date().setHours(0, 0, 0, 0));
    else {
      expect(allowed).toContain(key);
      expect(Number.isSafeInteger(count)).toBe(true);
      expect(count).toBeGreaterThanOrEqual(0);
    }
  }
}

export async function savedData(settings: Page, retained?: Retention) {
  const { local: { usage, ...local }, session, ...other } = await settings.evaluate(async () => ({
    local: await chrome.storage.local.get<{ models: { profiles: { id: string }[] }; usage?: { tokens: unknown } }>(),
    session: await chrome.storage.session.get(),
    sync: await chrome.storage.sync.get(),
    storage: { ...localStorage }, temporary: { ...sessionStorage }, caches: await caches.keys(),
  }));
  expect(other).toEqual({ sync: {}, storage: {}, temporary: {}, caches: [] });
  const id = expect.stringMatching(/^[a-f0-9-]{36}$/);
  expect(local.models.profiles).toEqual([customModel, notes].map(model => ({ ...model, id, provider: 'custom', revision: 0 })));
  for (const { apiKey } of [customModel, notes]) expect(JSON.stringify(local).split(apiKey)).toHaveLength(2);
  expect(JSON.stringify(local)).not.toMatch(/RAW_ERROR|ResultMarker|ferry|Inspect dock|Restart|Ignore rules|reader\.test|trap\.test/);
  await checkCache(settings, retained?.entries ?? []);
  if (!retained) {
    // Snapshot only reader-authored settings. All later snapshots must match
    // these values, apart from the two explicit preference changes.
    const target = 'Simplified Chinese';
    expect(local).toEqual({
      models: { profiles: local.models.profiles, defaultId: id },
      target, defaultStyle: { id: 'technical', revision: 1 },
      selectionProfileId: '', theme: 'system', interfaceLanguage: 'browser',
      glossary: [
        { id, target, source: 'port', translation: '本地港口', revision: 1 },
        { id, target, source: 'worker', translation: '工作进程', revision: 1 },
        { id, target, source: 'PRIVATE_MISS', translation: 'PRIVATE_TERM', revision: 1 },
      ],
      glossaryRevisions: [{ target, version: 3 }],
      promptCatalog: { defaultId: id, prompts: [
        { id, name: 'PRIVATE_NAME', body: prompt, revision: 1, version: 1 },
        { id, name: 'PRIVATE_DISABLED', body: 'PRIVATE_PROMPT', revision: 1, version: 1 },
      ] },
    });
    expect(usage).toBeUndefined();
    expect(session).toEqual({});
    return local;
  }
  const { article, regularCalls, restarted, action } = retained;
  const daily = { day: new Date().setHours(0, 0, 0, 0), tokens: expect.any(Object) };
  expect(usage).toEqual(daily);
  // Both sample requests originate in regular settings, even when the
  // article itself is opened in an Incognito window.
  checkTotals(usage?.tokens, regularCalls, 2);
  const expected: Record<string, unknown> = restarted ? {} : { usageReservations: [] };
  if (action) expected.cacheAction = action;
  if (article) {
    const names = Object.keys(session).filter(key => /^usage:\d+:[0-9a-f]{32}:0$/i.test(key));
    expect(names).toHaveLength(1);
    const name = names[0]!;
    expected[name] = expect.any(Object);
    checkTotals(session[name], article.calls, 0, true);
    if (article.incognito) {
      expect(await settings.evaluate(() => indexedDB.databases())).toEqual([]);
      expected.usagePrivateWindows = await settings.evaluate(async () =>
        (await chrome.windows.getAll()).filter(window => window.incognito).map(window => window.id));
      expected.usage = daily;
      checkTotals((session.usage as { tokens: unknown }).tokens, article.calls, 0);
    }
  }
  expect(session).toEqual(expected);
  return local;
}

// Probe the public messaging surface with a real cache key while the article
// and panel both have access. No storage data is returned by the injected script.
export async function checkAccess(settings: Page, panel: Page, incognito: boolean) {
  const key = incognito ? 'f'.repeat(64) : String((await cacheEntries(settings))[0]!.key);
  const access = await panel.evaluate(async key => {
    const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
    const catalog = await chrome.runtime.sendMessage({ type: 'model.read' });
    const denied = [
      { type: 'cache.summary' }, { type: 'cache.read', key }, { type: 'cache.list' },
      { type: 'cache.toggle', enabled: false }, { type: 'cache.clear' },
      { type: 'model.delete', id: catalog.defaultId }, { type: 'glossary.read' }, { type: 'prompt.read' },
    ];
    const [script] = await chrome.scripting.executeScript({
      target: { tabId: active!.id! },
      args: [[...denied, { type: 'model.read' }, { type: 'usage.read', windowId: active!.windowId }]],
      func: async messages => ({
        databases: await indexedDB.databases(),
        accepted: (await Promise.all(messages.map(async message =>
          (await chrome.runtime.sendMessage(message)) != null ? message.type : null))).filter(Boolean),
      }),
    });
    const manifest = chrome.runtime.getManifest();
    return {
      catalog, reader: script?.result,
      accepted: (await Promise.all(denied.map(async message =>
        (await chrome.runtime.sendMessage(message)) != null ? message.type : null))).filter(Boolean),
      permissions: manifest.permissions?.sort(), hosts: manifest.host_permissions ?? [],
      scripts: manifest.content_scripts ?? [], origins: (await chrome.permissions.getAll()).origins?.sort(),
    };
  }, key);
  const id = expect.any(String);
  expect(access).toEqual({
    catalog: {
      defaultId: id,
      profiles: [customModel, notes].map(({ name, baseUrl, modelId }) => ({
        id, name, baseUrl, modelId, provider: 'custom', hasKey: true, revision: expect.any(Number),
      })),
    },
    reader: { databases: [], accepted: [] }, accepted: [],
    permissions: ['activeTab', 'contextMenus', 'scripting', 'storage'], hosts: [], scripts: [],
    origins: ['https://model.test/*', 'https://notes.test/*'],
  });
}
