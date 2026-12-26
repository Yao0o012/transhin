import { translatedFormats } from './formats';
import { prose } from './code';
import type { Paragraph } from './protocol';

export function alignTranslations(paragraphs: Paragraph[], content: string): Paragraph[] {
  let translations: unknown;
  try {
    translations = JSON.parse(content)?.translations;
  } catch {
    return [];
  }
  if (!Array.isArray(translations)) return [];
  return paragraphs.flatMap(source => {
    const { id } = source;
    const matches = translations.filter((item: unknown) =>
      item && typeof item === 'object' && 'id' in item && item.id === id);
    const text = matches.length === 1 ? matches[0].text : undefined;
    if (typeof text !== 'string' || !/[\p{L}\p{N}\p{S}]/u.test(prose(text))) return [];
    const checked = translatedFormats(source, text, matches[0].formats);
    return [checked ? { id, text, formats: checked } : { id, text }];
  });
}
