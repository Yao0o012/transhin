import { codeMarkers } from '../translation/code';
import type { TranslationRequest } from '../translation/protocol';

// A fixed-order JSON tuple preserves field boundaries, including punctuation
// in user text. Never persist the tuple or use its digest outside the worker.
export async function pageCacheKey(url: string, input: TranslationRequest, index = 0) {
  const { target, model, style, prompt, glossaryRevision, paragraphs } = input;
  const item = paragraphs[index];
  if (!item) return;
  const group = paragraphs.filter(p => p.group === item.group);
  if (group.some(p => p.breaks?.length || p.formats?.length || p.text.match(codeMarkers))) return;
  const encoded = new TextEncoder().encode(JSON.stringify([
    'cache:1', 'page:1', new URL(url).origin, 'auto', target,
    model.id, model.revision, model.provider, model.baseUrl, model.modelId,
    style, prompt?.id, prompt?.revision, glossaryRevision,
    group.map(p => p.text), group.indexOf(item),
  ]));
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
