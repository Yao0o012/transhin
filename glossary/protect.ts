import { codeMarkers, escapeLiteral, protect, restoreCode } from '../translation/code';
import type { Term } from './entry';

// Pass the document's code markers through unchanged. Only the document has
// those literals. The background appends one local value per glossary hit.
export function protectTerms(text: string, terms: Term[]) {
  const values = text.match(codeMarkers) ?? [];
  function replaceWords(prose: string) {
    if (!terms.length) return prose;
    let result = '';
    let from = 0;
    while (from < prose.length) {
      const term = terms.find(item => prose.startsWith(item.source, from));
      if (term) {
        result += protect(values, escapeLiteral(term.translation ?? term.source));
        from += term.source.length;
      } else result += prose[from++];
    }
    return result;
  }

  let protectedText = '';
  let start = 0;
  for (const match of text.matchAll(codeMarkers)) {
    protectedText += replaceWords(text.slice(start, match.index)) + match[0];
    start = match.index + match[0].length;
  }
  return {
    text: protectedText + replaceWords(text.slice(start)),
    restore: (translated: string) => restoreCode(translated, values, 'model'),
  };
}
