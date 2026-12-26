import type { InlineFormat } from './formats';

// Protect source literals and reject forged markers, even if the response
// stops partway through a reserved name or its closing brackets.
export const codeMarkers = /\[\[CODE(?:_[^\s[\]]*\]\]|_[A-Za-z0-9_]*\]?|(?=\s|$|\]))/g;
export const marker = (index: number) => `[[CODE_${index}]]`;

export function prose(text: string) {
  return text.replace(codeMarkers, ' ');
}

// Hangul fillers and the braille blank are letters or symbols in Unicode.
const visibleContent = /(?![\p{Default_Ignorable_Code_Point}\u2800])[\p{L}\p{N}\p{S}]/u;

export function hasVisibleProse(text: string) {
  return visibleContent.test(prose(text));
}

export function protect(code: string[], literal: string, offset = 0) {
  code.push(literal);
  return marker(offset + code.length - 1);
}

export function protectMarkers(text: string, code: string[]) {
  return text.replace(codeMarkers, token => protect(code, token));
}

// A preferred translation can itself contain marker-like text. Escape opening
// brackets on the local hop only, after the model response is validated.
export const escapedBracket = '[[CODE_ESC]]';
export function escapeLiteral(text: string) {
  return text.replaceAll('[', escapedBracket);
}

export type TextEdit = { start: number; end: number; replacement: string };

export function editedPosition(edits: TextEdit[], offset: number) {
  let shifted = offset;
  for (const { start, end, replacement } of edits) {
    if (offset <= start) break;
    if (offset < end) return;
    shifted += replacement.length - (end - start);
  }
  return shifted;
}

// Edits are disjoint and in text order, which may differ between source
// and translation. A format edge inside one edit has no reliable mapping.
export function applyEdits(text: string, edits: TextEdit[], formats?: InlineFormat[]) {
  let result = '';
  let cursor = 0;
  for (const { start, end, replacement } of edits) {
    result += text.slice(cursor, start) + replacement;
    cursor = end;
  }
  result += text.slice(cursor);
  const mapped: InlineFormat[] = [];
  for (const format of formats ?? []) {
    const start = editedPosition(edits, format.start);
    const end = editedPosition(edits, format.end);
    if (start === undefined || end === undefined) return { text: result };
    mapped.push({ ...format, start, end });
  }
  return { text: result, formats: mapped.length ? mapped : undefined };
}

export function expandMarkers(text: string, code: string[], modelOffset?: number, formats?: InlineFormat[]) {
  const remaining = new Map(code.map((literal, index) => [marker((modelOffset ?? 0) + index), literal]));
  const edits: TextEdit[] = [];
  for (const { 0: token, index } of text.matchAll(codeMarkers)) {
    const replacement = modelOffset === undefined && token === escapedBracket ? '[' : remaining.get(token);
    if (replacement === undefined) return;
    remaining.delete(token);
    edits.push({ start: index, end: index + token.length, replacement });
  }
  if (!remaining.size) return applyEdits(text, edits, formats);
}

export function restoreCode(text: string, code: string[]) {
  return expandMarkers(text, code)?.text;
}

export function sameMarkers(source: string, result: string) {
  const expected = source.match(codeMarkers) ?? [];
  const given = result.match(codeMarkers) ?? [];
  return expected.length === given.length && expected.sort().join('') === given.sort().join('');
}
