import { ReadingPanel } from '../../ui/ReadingPanel';
import { useModels } from '../../ui/useModels';
import { createRoot } from 'react-dom/client';
import languages from '../../assets/languages.svg';
import { Brand } from '../../ui/Brand';
import { PreferencesProvider, usePreferences } from '../../ui/preferences';
import '../../ui/styles.css';

function Popup() {
  const { t } = usePreferences();
  const { catalog, error } = useModels();
  const hasModels = !!catalog?.profiles.length;
  return (
    <div className="w-[352px] bg-surface">
      <header className="flex items-center justify-between border-b border-line px-5 py-3">
        <Brand />
        {hasModels && <button className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium text-muted hover:bg-tint hover:text-accent"
          onClick={() => chrome.runtime.openOptionsPage()}>
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <path d="M3 7h3m6 0h9M3 17h9m6 0h3" />
            <circle cx="9" cy="7" r="3" /><circle cx="15" cy="17" r="3" />
          </svg>
          {t('Settings', '设置')}
        </button>}
      </header>
      {error && <p role="alert" className="p-5">{t('Unable to load models.', '模型加载失败。')}</p>}
      {catalog && <ReadingPanel catalog={catalog}>
        {hasModels ? <main className="p-5">
          <h1 className="text-lg font-semibold">{t('Choose a default model', '请选择默认模型')}</h1>
          <p className="mt-2 leading-relaxed text-muted">
            {t('Select a saved model in Settings to start translating.', '请先在设置中将一项已保存的模型设为默认模型。')}
          </p>
        </main> : <main className="bg-linear-to-b from-tint/60 to-surface px-6 pt-4 pb-6 text-center">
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
      </ReadingPanel>}
      <p className="px-5 pb-4 pt-2 text-xs leading-relaxed text-muted">
        {t(
          'Transhin uses temporary page access. Translating a selection sends selected text (including the sentence for a single word) to your model service, which may charge you.',
          'Transhin 使用临时网页访问权限。主动划词翻译会把选中文字发给所选模型服务，单词会附带所在句，服务可能收费。',
        )}
      </p>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <PreferencesProvider><Popup /></PreferencesProvider>,
);
