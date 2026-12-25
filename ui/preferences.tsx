import { createContext, useContext, useEffect, useLayoutEffect, useState, type ReactNode } from 'react';

import { targets } from '../translation/targets';

function readPreferences() {
  const language = localStorage.getItem('interfaceLanguage');
  const theme = localStorage.getItem('theme');
  return {
    target: localStorage.getItem('target')?.trim() || targets[0].name,
    theme: theme === 'light' || theme === 'dark' ? theme : 'system',
    interfaceLanguage: language === 'en' || language === 'zh-CN' ? language : 'browser',
    browserLanguage: navigator.language,
  } as const;
}

function usePagePreferences() {
  const [{ target, theme, interfaceLanguage, browserLanguage }, refresh] = useState(readPreferences);
  useEffect(() => {
    const update = () => refresh(readPreferences());
    window.addEventListener('storage', update);
    window.addEventListener('languagechange', update);
    return () => {
      window.removeEventListener('storage', update);
      window.removeEventListener('languagechange', update);
    };
  }, []);

  const browserDefault = /^zh(?:-|$)/i.test(browserLanguage) ? 'zh-CN' : 'en';
  const language = interfaceLanguage === 'browser' ? browserDefault : interfaceLanguage;
  useLayoutEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dataset.theme = theme;
  }, [language, theme]);

  return {
    language,
    t: (en: string, zh: string) => language === 'zh-CN' ? zh : en,
    interfaceLanguage,
    theme,
    target,
    setPreference(key: 'interfaceLanguage' | 'theme' | 'target', value: string) {
      localStorage.setItem(key, value);
      refresh(readPreferences());
    },
  } as const;
}

const PreferencesContext = createContext<ReturnType<typeof usePagePreferences> | null>(null);

export function PreferencesProvider({ children }: { children: ReactNode }) {
  return <PreferencesContext value={usePagePreferences()}>{children}</PreferencesContext>;
}

export function usePreferences() {
  return useContext(PreferencesContext)!;
}
