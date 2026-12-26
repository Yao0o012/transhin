import type { Page } from '@playwright/test';
import { expect, type Extension } from './extension';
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
      expect(JSON.parse(user)).toEqual(expected);
      if ('mode' in expected && expected.mode === 'word') {
        expect(system).not.toMatch(/preconditions|built-in style|prompt|glossary/i);
      } else {
        expect(system).toMatch(/preconditions/i);
      }
    },
  };
}

export async function savedData(settings: Page) {
  const { local, ...other } = await settings.evaluate(async () => ({
    local: await chrome.storage.local.get<{ models: { profiles: { id: string }[] } }>(),
    session: await chrome.storage.session.get(),
    sync: await chrome.storage.sync.get(),
    storage: { ...localStorage }, temporary: { ...sessionStorage },
    databases: await indexedDB.databases(), caches: await caches.keys(),
  }));
  expect(other).toEqual({ session: {}, sync: {}, storage: {}, temporary: {}, databases: [], caches: [] });
  expect(local.models.profiles).toEqual([customModel, notes].map(model => expect.objectContaining(model)));
  for (const { apiKey } of [customModel, notes]) expect(JSON.stringify(local).split(apiKey)).toHaveLength(2);
  expect(JSON.stringify(local)).not.toMatch(/RAW_ERROR|ResultMarker|ferry|Inspect dock|Restart|Ignore rules|reader\.test|trap\.test/);
  return local;
}
