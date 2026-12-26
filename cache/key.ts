import { codeMarkers } from '../translation/code';
import type { TranslationRequest } from '../translation/protocol';

// A fixed-order JSON tuple preserves field boundaries, including punctuation
// in user text. Never persist the tuple or use its digest outside the worker.
export async function pageCacheKey(url: string, input: TranslationRequest) {
  const { target, model, style, prompt, glossaryRevision, paragraphs } = input;
  const [single] = paragraphs;
  if (paragraphs.length !== 1 || !single || single.breaks?.length || single.formats?.length
    || single.text.match(codeMarkers)) return;
  const encoded = new TextEncoder().encode(JSON.stringify([
    'cache:1', 'page:1', new URL(url).origin, 'auto', target,
    model.id, model.revision, model.provider, model.baseUrl, model.modelId,
    style, prompt?.id, prompt?.revision, glossaryRevision, single.text,
  ]));
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
