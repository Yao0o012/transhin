import { sify, tify } from 'chinese-conv';
import { prose } from './code';
import { targets } from './targets';

function targetCode(target: string) {
  const preset = targets.find(item => item.name.toLowerCase() === target.toLowerCase() || item.zh === target);
  if (preset) return preset.code;
  if (/^[a-z]{2,3}(-[a-z0-9]+)*$/i.test(target)) {
    try {
      const locale = new Intl.Locale(target).maximize();
      return locale.language === 'zh' ? 'zh-' + locale.script : locale.language;
    } catch {
      // A custom value need not be a valid language tag.
    }
  }
}

function customNameMatches(target: string, language: string) {
  return ['en', 'zh', language].some(locale => {
    const names = new Intl.DisplayNames(locale, { type: 'language' });
    return names.of(language)?.toLowerCase() === target.toLowerCase();
  });
}

function script(text: string) {
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return 'ja';
  if (/\p{Script=Hangul}/u.test(text)) return 'ko';
  // Count Latin words, not letters. Product names can be long even in a short Chinese sentence.
  const han = text.match(/\p{Script=Han}/gu)?.length ?? 0;
  const words = text.match(/\p{Script=Latin}+/gu)?.length ?? 0;
  return han > words ? 'zh' : undefined;
}

async function detect(text: string, target?: string) {
  // A parenthetical gloss can be longer than the title it explains.
  const heading = text.replace(/\s*[（(][^()（）]*[）)]\s*[.。]?$/u, '');
  const primary = /\p{L}/u.test(heading) ? heading : text;
  const language = script(primary);
  if (language || (target && ['zh-Hans', 'zh-Hant', 'ja', 'ko'].includes(target))) return language;
  // Chrome's compact language detector runs locally, without downloading a model.
  const result = await globalThis.chrome?.i18n?.detectLanguage?.(primary).catch(() => undefined);
  const best = result?.languages[0];
  // Chrome may report 100% for a short word while explicitly marking it unreliable.
  if (result?.isReliable && best && best.percentage > 50 && best.language !== 'und') return best.language;
}

export async function filterUnits<T extends { text: string }>(units: T[], target: string): Promise<T[]> {
  const code = targetCode(target);
  const texts = units.map(unit => prose(unit.text).trim());
  const languages = await Promise.all(texts.map(text => detect(text, code)));
  const matches = new Map<string, boolean>();
  return units.filter((_, index) => {
    const text = texts[index]!;
    let language = languages[index];
    if (!language && code === 'en' && text.length <= 40 && /^[A-Za-z][A-Za-z0-9\s.,!?&'():/-]*$/.test(text)) {
      // Borrow a nearby English passage only for undetected short Latin text.
      const neighbors = [languages[index - 1], languages[index + 1]];
      if (neighbors.includes('en') && neighbors.every(item => !item || item === 'en')) language = 'en';
    }
    if (language === 'zh' && /^\p{Script=Han}{1,6}$/u.test(text)) {
      // Short headings written only in kanji can belong to a Japanese passage.
      const neighbors = [languages[index - 1], languages[index + 1]];
      if (neighbors.includes('ja') && !neighbors.includes('zh') && tify(text) === text) language = 'ja';
    }
    if (language === 'zh') {
      if (code === 'zh-Hans') return sify(text) !== text;
      if (code === 'zh-Hant') return tify(text) !== text;
    }
    if (!language) return true;
    if (code) return code !== language;
    if (!matches.has(language)) matches.set(language, customNameMatches(target, language));
    return !matches.get(language);
  });
}
