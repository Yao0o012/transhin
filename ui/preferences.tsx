import { createContext, useContext, useEffect, useLayoutEffect, useState, type ReactNode } from 'react';
import { loadPreferences, migrationNotice, resolvePreferences, type Preferences } from '../preferences';
import { defaultStyle } from '../translation/styles';
import { targets } from '../translation/targets';

function openPreferences(onInitialLoad: () => void) {
  return navigator.locks.request('preferences', async () => {
    const saved = await loadPreferences();
    if (saved) return saved;

    const language = localStorage.getItem('interfaceLanguage');
    const theme = localStorage.getItem('theme');
    const legacy: Preferences = {
      defaultStyle: defaultStyle(),
      selectionProfileId: '',
      target: localStorage.getItem('target')?.trim() || targets[0].name,
      theme: theme === 'light' || theme === 'dark' ? theme : 'system',
      interfaceLanguage: language === 'en' || language === 'zh-CN' ? language : 'browser',
    };
    await chrome.storage.local.set(legacy);
    onInitialLoad();
    return resolvePreferences(legacy);
  });
}

type PagePreferences = ReturnType<typeof resolvePreferences> & {
  initialLoad: boolean;
  t(en: string, zh: string): string;
  setPreference(key: Exclude<keyof Preferences, 'defaultStyle'>, value: string): void;
};
const PreferencesContext = createContext<PagePreferences | null>(null);

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const [preferences, setPreferences] = useState<ReturnType<typeof resolvePreferences>>();
  const [initialLoad, setInitialLoad] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const refresh = () => openPreferences(() => setInitialLoad(true)).then(setPreferences, () => setFailed(true));
    const changed = (changes: Record<string, chrome.storage.StorageChange>) => {
      if (changes.target || changes.theme || changes.interfaceLanguage || changes.selectionProfileId || changes.defaultStyle) void refresh();
    };
    chrome.storage.local.onChanged.addListener(changed);
    window.addEventListener('languagechange', refresh);
    void refresh();
    return () => {
      chrome.storage.local.onChanged.removeListener(changed);
      window.removeEventListener('languagechange', refresh);
    };
  }, []);

  useLayoutEffect(() => {
    if (!preferences) return;
    document.documentElement.lang = preferences.language;
    document.documentElement.dataset.theme = preferences.theme;
  }, [preferences]);

  if (failed) return <p role="alert">{migrationNotice}</p>;
  if (!preferences) return null;
  return <PreferencesContext value={{
    ...preferences, initialLoad,
    t: (en, zh) => preferences.language === 'zh-CN' ? zh : en,
    setPreference(key, value) {
      // Independent keys avoid replacing an edit made in a second settings tab.
      void chrome.storage.local.set({ [key]: value }).catch(() => setFailed(true));
      setPreferences(resolvePreferences({ ...preferences, [key]: value }));
    },
  }}>{children}</PreferencesContext>;
}

export function usePreferences() {
  return useContext(PreferencesContext)!;
}
