import { TokenLimitSettings } from '../../ui/TokenLimits';
import { ConcurrencySettings } from '../../ui/ConcurrencySettings';
import { UsageSummary } from '../../ui/UsageSummary';
import { useState, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { Prompts } from '../../ui/Prompts';
import { BatchSettings } from '../../ui/BatchSettings';
import { Glossary } from '../../ui/Glossary';
import { CacheSettings } from '../../ui/CacheSettings';
import { Brand } from '../../ui/Brand';
import { DefaultTranslationStyle } from '../../ui/TranslationStyle';
import { TargetLanguage } from '../../ui/TargetLanguage';
import { Models } from '../../ui/Models';
import { useModels } from '../../ui/useModels';
import { SelectionSummary } from '../../ui/SelectionSummary';
import { useGlossarySummary, usePromptChoices } from '../../ui/useRuleSummaries';
import { PreferencesProvider, usePreferences } from '../../ui/preferences';
import '../../ui/styles.css';

function Privacy() {
  const { t } = usePreferences();
  return (
    <div className="panel space-y-6 p-7 leading-relaxed">
      <section>
        <h2 className="font-semibold">{t('When text leaves your browser', '何时发送文本')}</h2>
        <p className="mt-1 text-muted">
          {t(
            'Opening the panel or browsing a page sends no text. When you start a translation, Transhin sends the text directly to your chosen model provider.',
            '浏览网页或打开面板时不会发送文本。开始翻译后，Transhin 会将文本直接发送给你选择的模型服务商。',
          )}
        </p>
      </section>
      <section>
        <h2 className="font-semibold">{t('Local storage', '本地存储')}</h2>
        <p className="mt-1 text-muted">
          {t(
            'Model settings and API keys stay in this Chrome profile. Keys are stored unencrypted and aren’t synced across devices.',
            '模型设置和 API 密钥保存在当前 Chrome 个人资料中。密钥以明文存储，不会跨设备同步。',
          )}
        </p>
      </section>
    </div>
  );
}

function KeyboardShortcuts() {
  const { t } = usePreferences();
  const [commands, setCommands] = useState<chrome.commands.Command[]>([]);
  useEffect(() => {
    const refresh = () => { void chrome.commands.getAll().then(setCommands); };
    refresh();
    window.addEventListener('focus', refresh);
    chrome.tabs.onActivated.addListener(refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      chrome.tabs.onActivated.removeListener(refresh);
    };
  }, []);
  const actions = [
    { name: 'toggle-page', label: t('Translate this page or restore original', '翻译此页或恢复原文') },
    { name: 'translate-selection', label: t('Translate selected text', '翻译选中文本') },
  ];
  return <section className="space-y-3 border-t border-line py-6">
    <h2 className="font-semibold">{t('Keyboard shortcuts', '键盘快捷键')}</h2>
    {actions.map(({ name, label }) => <div key={name} className="flex flex-wrap items-center justify-between gap-2">
      <span>{label}</span>
      <kbd className="rounded-lg border border-line bg-canvas px-2 py-1">
        {commands.find(command => command.name === name)?.shortcut || t('Unassigned', '未分配')}
      </kbd>
    </div>)}
    <p className="text-muted">{t('Change shortcuts in Chrome under Extensions → Keyboard shortcuts.',
      '在 Chrome 的「扩展程序 → 键盘快捷键」中更改快捷键。')}</p>
  </section>;
}

function Preferences() {
  const { t, target, interfaceLanguage, theme, setPreference } = usePreferences();
  const themes = [
    { value: 'system', name: t('System', '跟随系统'), icon: 'M3 4h18v13H3z M8 21h8 M12 17v4' },
    { value: 'light', name: t('Light', '浅色'), icon: 'M7 12a5 5 0 1 0 10 0 5 5 0 1 0-10 0 M12 1v2m0 18v2 M1 12h2m18 0h2 M4 4l1.5 1.5m13 13L20 20 M20 4l-1.5 1.5m-13 13L4 20' },
    { value: 'dark', name: t('Dark', '深色'), icon: 'M20.8 14.5A9 9 0 0 1 9.5 3.2a9 9 0 1 0 11.3 11.3Z' },
  ];
  return (
    <div className="panel px-6">
      <div className="flex flex-wrap items-center justify-between gap-4 py-6">
        <div>
          <label className="font-semibold" htmlFor="interface-language">{t('Interface language', '界面语言')}</label>
          <p className="mt-1 text-muted">{t('Your translation language stays the same.', '不影响翻译目标语言。')}</p>
        </div>
        <select id="interface-language" value={interfaceLanguage}
          className="min-h-10 w-48 rounded-xl border border-line bg-surface px-3"
          onChange={event => setPreference('interfaceLanguage', event.target.value)}>
          <option value="browser">{t('Follow browser', '跟随浏览器')}</option>
          <option value="en" lang="en">English</option>
          <option value="zh-CN" lang="zh-CN">简体中文</option>
        </select>
      </div>
      <div className="flex flex-wrap items-start justify-between gap-4 border-t border-line py-6">
        <div>
          <p className="font-semibold">{t('Default target language', '默认目标语言')}</p>
          <p className="mt-1 text-muted">{t('Each paragraph’s language is detected automatically.', '自动识别每个段落的原文语言。')}</p>
        </div>
        <div className="w-48">
          <TargetLanguage label={t('Default target language', '默认目标语言')} value={target}
            onChange={value => setPreference('target', value)} />
        </div>
      </div>
      <DefaultTranslationStyle />
      <div className="border-t border-line py-6">
        <fieldset className="@container">
          <legend className="font-semibold">{t('Appearance', '外观')}</legend>
          <div className="mt-4 grid grid-cols-3 gap-3">
            {themes.map(({ value, name, icon }) => (
              <label key={value}
                className="flex cursor-pointer flex-col items-center gap-2 rounded-xl border border-line p-3
                  text-muted hover:bg-canvas has-checked:border-accent has-checked:bg-tint has-checked:text-accent
                  @min-[460px]:flex-row @min-[460px]:gap-3 @min-[460px]:p-4">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true"
                  stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d={icon} />
                </svg>
                <span className="font-medium">{name}</span>
                <input type="radio" name="theme" value={value} checked={theme === value}
                  className="size-4 accent-accent @min-[460px]:ml-auto" onChange={() => setPreference('theme', value)} />
              </label>
            ))}
          </div>
        </fieldset>
      </div>
      <KeyboardShortcuts />
    </div>
  );
}

function Advanced() {
  const { t, target, selectionProfileId, setPreference } = usePreferences();
  const prompts = usePromptChoices();
  const glossary = useGlossarySummary(target);
  const { catalog, error } = useModels({ live: true });
  if (error) return <p role="alert">{t('Unable to load models. Reopen settings.', '模型加载失败，请重新打开设置。')}</p>;
  if (!catalog) return null;
  const missing = selectionProfileId !== '' && !catalog.profiles.some(item => item.id === selectionProfileId);
  return (
    <section className="panel p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <label htmlFor="selection-model" className="font-semibold">{t('Selection model', '划词模型')}</label>
        <select id="selection-model" value={selectionProfileId}
          className="min-h-10 w-64 max-w-full rounded-xl border border-line bg-surface px-3"
          onChange={event => setPreference('selectionProfileId', event.target.value)}>
          <option value="">{t('Share with page translation', '与整页共用')}</option>
          {missing && <option value={selectionProfileId} disabled>{t('Unavailable model', '模型已失效')}</option>}
          {catalog.profiles.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </div>
      <SelectionSummary count={glossary?.count} catalog={catalog} prompts={prompts} />
    </section>
  );
}

function Settings() {
  const { t } = usePreferences();
  const title = t('Settings', '设置');
  useEffect(() => {
    document.title = 'Transhin · ' + title;
  }, [title]);
  const sections = [
    { id: 'models', title: t('Models', '模型'), icon: 'm12 3 10 5-10 5L2 8z M2 12l10 5 10-5 M2 16l10 5 10-5' },
    { id: 'preferences', title: t('Preferences', '偏好设置'), icon: 'M3 7h4m6 0h8M3 17h8m6 0h4M7 7a3 3 0 1 0 6 0 3 3 0 1 0-6 0m4 10a3 3 0 1 0 6 0 3 3 0 1 0-6 0' },
    { id: 'advanced', title: t('Advanced', '高级设置'), icon: 'M5 4v16m14-16v16M12 4v16M2 9h6m1 6h6m1-8h6' },
    { id: 'prompts', title: t('Custom prompts', '自定义提示词'), icon: 'M4 4h16v13H9l-5 4Z M8 8h8 M8 12h5' },
    { id: 'glossary', title: t('Glossary', '用户术语表'), icon: 'M5 3h15v18H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z M3 19a2 2 0 0 1 2-2h15 M8 8h7 M8 12h4' },
    { id: 'usage', title: t('Usage and performance', '用量与性能'), icon: 'M3 3v18h18 M8 16v-5m5 5V5m5 11V8' },
    { id: 'privacy', title: t('Privacy', '隐私'), icon: 'm12 3 8 3v5q0 6-8 10-8-4-8-10V6z M9 12l2 2 4-5' },
  ];
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const update = () => setHash(location.hash);
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  const current = sections.find(section => '#' + section.id === hash) ?? sections[0]!;

  return (
    <div className="mx-auto grid max-w-5xl gap-8 px-6 py-10 sm:grid-cols-[190px_1fr] lg:gap-16 lg:py-16">
      <aside>
        <div className="px-3"><Brand /></div>
        <nav aria-label={title} className="mt-8 flex flex-wrap gap-1 sm:flex-col">
          {sections.map(({ id, title, icon }) => (
            <a key={id} href={'#' + id} aria-current={current.id === id ? 'page' : undefined}
              className="flex items-center gap-3 rounded-xl px-3 py-3 font-medium text-muted hover:bg-surface
                aria-[current]:bg-tint aria-[current]:text-accent">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"
                stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d={icon} />
              </svg>
              {title}
            </a>
          ))}
        </nav>
      </aside>
      <main className="min-w-0">
        <h1 className="mb-7 text-2xl font-bold tracking-tight">{current.title}</h1>
        {current.id === 'models' && <Models />}
        {current.id === 'preferences' && <Preferences />}
        {current.id === 'advanced' && <Advanced />}
        {current.id === 'prompts' && <Prompts />}
        {current.id === 'glossary' && <Glossary />}
        {current.id === 'usage' && <div className="space-y-5">
          <UsageSummary />
          <TokenLimitSettings />
          <CacheSettings />
          <BatchSettings />
          <ConcurrencySettings />
        </div>}
        {current.id === 'privacy' && <Privacy />}
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <PreferencesProvider><Settings /></PreferencesProvider>,
);
