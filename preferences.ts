import { defaultStyle, type DefaultStyle } from './translation/styles';
import type { InterfaceLanguage, PageChoice } from './translation/protocol';

export type Preferences = {
  target: string;
  defaultStyle: DefaultStyle;
  selectionProfileId: string;
  theme: 'light' | 'dark' | 'system';
  interfaceLanguage: InterfaceLanguage | 'browser';
};

// Resolve the ID before looking up the account. A missing explicit choice stays missing.
export function selectionChoice(preferences: Preferences, defaultId?: string, page: PageChoice = {}) {
  return {
    id: preferences.selectionProfileId === '' ? page.profileId ?? defaultId : preferences.selectionProfileId,
    target: page.target ?? preferences.target,
  };
}

export function resolvePreferences(preferences: Preferences) {
  const { interfaceLanguage } = preferences;
  const browserDefault = /^zh(?:-|$)/i.test(navigator.language) ? 'zh-CN' : 'en';
  const language: InterfaceLanguage = interfaceLanguage === 'browser' ? browserDefault : interfaceLanguage;
  return { ...preferences, language };
}

export const migrationNotice = 'Open the Transhin panel or Settings to load your preferences, then try again. '
  + '请先打开 Transhin 面板或设置页，载入偏好后重试。';

// Only an extension page can distinguish missing v0.1 preferences from defaults.
// Background commands must wait for that first read before choosing a target.
export async function loadPreferences() {
  await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  const { target, theme, interfaceLanguage, selectionProfileId = '', defaultStyle: style } = await chrome.storage.local.get<Partial<Preferences>>(
    ['target', 'theme', 'interfaceLanguage', 'selectionProfileId', 'defaultStyle'],
  );
  if (!target || !theme || !interfaceLanguage) return;
  return resolvePreferences({ target, theme, interfaceLanguage, selectionProfileId, defaultStyle: defaultStyle(style) });
}
