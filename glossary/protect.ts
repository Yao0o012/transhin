import { applyEdits, codeMarkers, escapeLiteral, expandMarkers, prose, protect, type TextEdit } from '../translation/code';
import type { InlineFormat } from '../translation/formats';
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

// A document may restart numbering in every paragraph. On the wire each
// occurrence owns a distinct number, including terms and literal markers.
type Source = { text: string; breaks?: number[]; formats?: InlineFormat[]; cutStart?: boolean; cutEnd?: boolean };

export function protectParagraphs(paragraphs: Source[], terms: Term[]) {
  let offset = 0;
  return paragraphs.map(source => {
    const result = protectParagraph(source, terms, offset);
    offset += result.count;
    return result;
  });
}

export function protectTerms(text: string, terms: Term[], breaks: number[] = []) {
  return protectParagraph({ text, breaks }, terms, 0);
}

function protectParagraph({ text, breaks = [], formats, cutStart, cutEnd }: Source, terms: Term[], markerOffset: number) {
  const values: string[] = [];
  const edits: TextEdit[] = [];
  const longestFirst = terms.toSorted((a, b) => b.source.length - a.source.length);
  function replaceWords(prose: string, offset: number) {
    if (!terms.length) return;
    const { normalized, offsets } = comparable(prose);
    const inside = /(?<=[\p{Script=Latin}\p{Nd}_]\p{M}*)(?=[\p{Script=Latin}\p{Nd}_])/uy;
    function insideWord(index: number) {
      if (cutStart && offset === 0 && index === 0) return true;
      if (cutEnd && offset + prose.length === text.length && index === normalized.length) return true;
      inside.lastIndex = index;
      return inside.test(normalized);
    }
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
      edits.push({
        start: offset + start, end: offset + end,
        replacement: protect(values, escapeLiteral(term.translation ?? prose.slice(start, end)), markerOffset),
      });
      consumed = end;
    }
  }

  let start = 0;
  for (const match of text.matchAll(codeMarkers)) {
    replaceWords(text.slice(start, match.index), start);
    // The literal never left the document. Restore its original marker.
    start = match.index + match[0].length;
    edits.push({ start: match.index, end: start, replacement: protect(values, match[0], markerOffset) });
  }
  replaceWords(text.slice(start), start);
  const source = applyEdits(text, edits, formats);
  const restoreParagraph = (translated: string, ranges?: InlineFormat[]) =>
    expandMarkers(translated, values, markerOffset, ranges);
  return {
    ...source,
    count: values.length,
    local: /^[\s\p{P}]*$/u.test(prose(source.text)),
    restoreParagraph,
    restore: (translated: string) => restoreParagraph(translated)?.text,
  };
}
