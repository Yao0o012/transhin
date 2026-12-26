import { codeMarkers, escapeLiteral, prose, protect, restoreCode } from '../translation/code';
import type { Term } from './entry';

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

// Comparable offsets can differ from document offsets (e.g. e + acute).
// Only complete graphemes can begin or end a hit. Keep the actual spelling.
function comparable(prose: string) {
  let normalized = '';
  const offsets = new Map<number, number>([[0, 0]]);
  for (const { segment, index } of graphemes.segment(prose)) {
    if (/^\s+$/u.test(segment)) {
      if (!normalized.endsWith(' ')) normalized += ' ';
    } else normalized += segment.normalize('NFC');
    offsets.set(normalized.length, index + segment.length);
  }
  return { normalized, offsets };
}

// Pass the document's code markers through unchanged. Only the document has
// those literals. The background appends one local value per glossary hit.
export function protectTerms(text: string, terms: Term[], breaks: number[] = []) {
  const values = text.match(codeMarkers) ?? [];
  const longestFirst = terms.toSorted((a, b) => b.source.length - a.source.length);
  function replaceWords(prose: string, offset: number) {
    if (!terms.length) return prose;
    const { normalized, offsets } = comparable(prose);
    const inside = /(?<=[\p{Script=Latin}\p{Nd}_]\p{M}*)(?=[\p{Script=Latin}\p{Nd}_])/uy;
    function insideWord(index: number) {
      inside.lastIndex = index;
      return inside.test(normalized);
    }
    let result = '';
    let consumed = 0;
    for (const [from, start] of offsets) {
      if (start < consumed || insideWord(from)) continue;
      const term = longestFirst.find(({ source }) => {
        if (!normalized.startsWith(source, from)) return false;
        const end = offsets.get(from + source.length);
        return end !== undefined && !insideWord(from + source.length)
          && !breaks.some(point => offset + start < point && point < offset + end);
      });
      if (!term) continue;
      const end = offsets.get(from + term.source.length)!;
      result += prose.slice(consumed, start);
      result += protect(values, escapeLiteral(term.translation ?? prose.slice(start, end)));
      consumed = end;
    }
    return result + prose.slice(consumed);
  }

  let protectedText = '';
  let start = 0;
  for (const match of text.matchAll(codeMarkers)) {
    protectedText += replaceWords(text.slice(start, match.index), start) + match[0];
    start = match.index + match[0].length;
  }
  protectedText += replaceWords(text.slice(start), start);
  return {
    text: protectedText,
    local: /^[\s\p{P}]*$/u.test(prose(protectedText)),
    restore: (translated: string) => restoreCode(translated, values, 'model'),
  };
}
