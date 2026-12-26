import { translatedFormats } from './formats';
import { prose, sameMarkers } from './code';
import type { Paragraph } from './protocol';

// Hangul fillers and the braille blank are letters or symbols in Unicode.
const visibleContent = /(?![\p{Default_Ignorable_Code_Point}\u2800])[\p{L}\p{N}\p{S}]/u;

export function alignTranslations(paragraphs: Paragraph[], content: string, apiKey = ''): Paragraph[] {
  let translations: unknown;
  try {
    // A JSON escape can hide an echo from the transport's raw content check.
    // Reject the entire response before discarding duplicate or unknown IDs.
    translations = JSON.parse(content, (key, value) => {
      if (apiKey && (key.includes(apiKey) || (typeof value === 'string' && value.includes(apiKey)))) {
        throw new Error('Invalid response');
      }
      return value;
    })?.translations;
  } catch {
    return [];
  }
  if (!Array.isArray(translations)) return [];
  return paragraphs.flatMap(source => {
    const { id } = source;
    const matches = translations.filter((item: unknown) =>
      item && typeof item === 'object' && 'id' in item && item.id === id);
    const text = matches.length === 1 ? matches[0].text : undefined;
    if (typeof text !== 'string' || !visibleContent.test(prose(text)) || !sameMarkers(source.text, text)) return [];
    const checked = translatedFormats(source, text, matches[0].formats);
    return [checked ? { id, text, formats: checked } : { id, text }];
  });
}
