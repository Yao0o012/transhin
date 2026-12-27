import { digest as sha256 } from 'ohash/crypto';
import type { SelectionRequest } from '../selection/format';
import { codeMarkers } from '../translation/code';
import type { Selection, TranslationRequest } from '../translation/protocol';

// A fixed-order JSON tuple preserves field boundaries, including punctuation
// in user text. Never persist the tuple or use its digest outside the worker.
function connectionFields(url: string, { target, model }: Selection) {
  return [
    new URL(url).origin, 'auto', target,
    model.id, model.revision, model.provider, model.baseUrl, model.modelId,
  ] as const;
}

export async function pageCacheKey(url: string, input: TranslationRequest, index = 0) {
  const { style, prompt, glossaryRevision, paragraphs } = input;
  const item = paragraphs[index];
  if (!item) return;
  const group = paragraphs.filter(p => p.group === item.group);
  if (group.some(p => !p.literalDigest && p.text.match(codeMarkers))) return;
  return digest([
    'cache:1', 'page:2', ...connectionFields(url, input),
    style, prompt?.id, prompt?.revision, glossaryRevision,
    group.map(p => [
      p.text, p.literalDigest, p.breaks, p.formats?.map(({ kind, start, end }) => [kind, start, end]),
    ]), group.indexOf(item),
  ]);
}

export async function selectionCacheKey(url: string, input: SelectionRequest) {
  const { glossaryRevision, operation, rules } = input;
  const fields = [
    'cache:1', operation.mode === 'word' ? 'word:1' : 'direct:1', ...connectionFields(url, input),
    glossaryRevision, operation.text,
  ];
  if (operation.mode === 'word') return digest([...fields, operation.wholeWord, operation.sentence, operation.offset]);
  if (!rules || (operation.text.match(codeMarkers) && !operation.literalDigest)) return;
  const prompt = input.shared ? rules.prompt : undefined;
  return digest([
    ...fields, operation.literalDigest, !!operation.cutStart, !!operation.cutEnd, input.shared, rules.style, prompt?.id, prompt?.revision,
  ]);
}

// Compute in the original document. Only the digest crosses to the worker.
// HTTP pages lack SubtleCrypto, so use the same SHA-256 helper on both schemes.
export function literalDigest(code: string[]) {
  if (code.length) return sha256(JSON.stringify(code));
}

async function digest(fields: unknown[]) {
  const encoded = new TextEncoder().encode(JSON.stringify(fields));
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
