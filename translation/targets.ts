// Stable model-facing names stay independent of the extension's interface language.
export const targets = [
  { name: 'Simplified Chinese', zh: '简体中文', code: 'zh-Hans' },
  { name: 'Traditional Chinese', zh: '繁体中文', code: 'zh-Hant' },
  { name: 'English', zh: '英语', code: 'en' },
  { name: 'Japanese', zh: '日语', code: 'ja' },
  { name: 'Korean', zh: '韩语', code: 'ko' },
  { name: 'French', zh: '法语', code: 'fr' },
  { name: 'Spanish', zh: '西班牙语', code: 'es' },
  { name: 'German', zh: '德语', code: 'de' },
  { name: 'Italian', zh: '意大利语', code: 'it' },
  { name: 'Portuguese', zh: '葡萄牙语', code: 'pt' },
  { name: 'Russian', zh: '俄语', code: 'ru' },
  { name: 'Arabic', zh: '阿拉伯语', code: 'ar' },
] as const;
