const markers = /\[\[CODE_\d+\]\]/g;
const marker = (index: number) => `[[CODE_${index}]]`;

export function prose(text: string) {
  return text.replace(markers, ' ');
}

export function protect(code: string[], literal: string) {
  code.push(literal);
  return marker(code.length - 1);
}

export function protectMarkers(text: string, code: string[]) {
  return text.replace(markers, token => protect(code, token));
}

export function restoreCode(text: string, code: string[]) {
  const remaining = new Map(code.map((literal, index) => [marker(index), literal]));
  let valid = true;
  const restored = text.replace(markers, token => {
    const literal = remaining.get(token);
    if (!remaining.delete(token)) valid = false;
    return literal ?? '';
  });
  return valid && !remaining.size ? restored : undefined;
}

export function sameMarkers(source: string, result: string) {
  const expected = source.match(markers) ?? [];
  const given = result.match(markers) ?? [];
  return expected.length === given.length && expected.sort().join('') === given.sort().join('');
}
