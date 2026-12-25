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
  return paragraphs.flatMap(({ id }) => {
    const matches = translations.filter((item: unknown) =>
      item && typeof item === 'object' && 'id' in item && item.id === id);
    const text = matches.length === 1 ? matches[0].text : undefined;
    return typeof text === 'string' && /[\p{L}\p{N}\p{S}]/u.test(prose(text)) ? [{ id, text }] : [];
  });
}
