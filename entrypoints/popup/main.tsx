import { useModels } from '../../ui/useModels';
import { createRoot } from 'react-dom/client';
import languages from '../../assets/languages.svg';
import { Brand } from '../../ui/Brand';
import { PreferencesProvider, usePreferences } from '../../ui/preferences';
import '../../ui/styles.css';

function Popup() {
  const { t } = usePreferences();
  const { catalog, error } = useModels();
  const profile = catalog?.profiles.find(item => item.id === catalog.defaultId);
  return (
    <div className="w-[352px] bg-surface">
      <header className="border-b border-line px-5 py-4">
        <Brand />
      </header>
      {error && <p role="alert" className="p-5">{t('Unable to load models.', '模型加载失败。')}</p>}
      {profile && <main className="p-5">
        <h1 className="text-sm text-muted">{t('Default model', '默认模型')}</h1>
        <p className="mt-1 text-lg font-semibold wrap-anywhere">{profile.name}</p>
        <p className="mt-1 text-xs text-muted wrap-anywhere">{profile.baseUrl}</p>
        <button className="primary mt-5 w-full" onClick={() => chrome.runtime.openOptionsPage()}>
          {t('Settings', '设置')}
        </button>
      </main>}
      {catalog && catalog.profiles.length > 0 && !profile && <main className="p-5">
        <h1 className="text-lg font-semibold">{t('Choose a default model', '请选择默认模型')}</h1>
        <p className="mt-2 leading-relaxed text-muted">
          {t('Select a saved model in Settings to start translating.', '请先在设置中将一项已保存的模型设为默认模型。')}
        </p>
        <button className="primary mt-5 w-full" onClick={() => chrome.runtime.openOptionsPage()}>
          {t('Settings', '设置')}
        </button>
      </main>}
      {catalog?.profiles.length === 0 && <main className="bg-linear-to-b from-tint/60 to-surface px-6 pt-4 pb-6 text-center">
        <img className="mx-auto" src={languages} width="224" height="108" alt="" />
        <h1 className="mt-2 text-xl font-bold tracking-tight">{t('Read in two languages', '双语对照阅读')}</h1>
        <p className="mt-2 leading-relaxed text-muted">
          {t(
            'Connect your own model to see a translation below each original paragraph.',
            '连接自己的模型，在网页的每段原文下方阅读译文。',
          )}
        </p>
        <button className="primary mt-5 w-full" onClick={() => chrome.runtime.openOptionsPage()}>
          {t('Set up a model', '配置模型')}
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4 12h15m-6-6 6 6-6 6" />
          </svg>
        </button>
      </main>}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <PreferencesProvider><Popup /></PreferencesProvider>,
);
