export const codeMarkers = /\[\[CODE_(?:\d+|ESC)\]\]/g;
const marker = (index: number) => `[[CODE_${index}]]`;

export function prose(text: string) {
  return text.replace(codeMarkers, ' ');
}

export function protect(code: string[], literal: string) {
  code.push(literal);
  return marker(code.length - 1);
}

export function protectMarkers(text: string, code: string[]) {
  return text.replace(codeMarkers, token => protect(code, token));
}

// A preferred translation can itself contain marker-like text. Escape opening
// brackets on the local hop only, after the model response is validated.
const escapedBracket = '[[CODE_ESC]]';
export function escapeLiteral(text: string) {
  return text.replaceAll('[', escapedBracket);
}

export function restoreCode(text: string, code: string[], stage: 'model' | 'document' = 'document') {
  const remaining = new Map(code.map((literal, index) => [marker(index), literal]));
  let valid = true;
  const restored = text.replace(codeMarkers, token => {
    if (stage === 'document' && token === escapedBracket) return '[';
    const literal = remaining.get(token);
    if (!remaining.delete(token)) valid = false;
    return literal ?? '';
  });
  return valid && !remaining.size ? restored : undefined;
}

export function sameMarkers(source: string, result: string) {
  const expected = source.match(codeMarkers) ?? [];
  const given = result.match(codeMarkers) ?? [];
  return expected.length === given.length && expected.sort().join('') === given.sort().join('');
}
