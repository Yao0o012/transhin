import type { Catalog } from '../models/profile';
import { selectionChoice } from '../preferences';
import type { PageChoice } from '../translation/protocol';
import { targetLabel } from './TargetLanguage';
import { usePreferences } from './preferences';

export function SelectionSummary({ catalog, page }: { catalog: Catalog; page?: PageChoice }) {
  const preferences = usePreferences();
  const { t, selectionProfileId } = preferences;
  const { id, target } = selectionChoice(preferences, catalog.defaultId, page);
  const profile = catalog.profiles.find(item => item.id === id);
  const title = t('Selection translation', '划词翻译');
  const shared = page && selectionProfileId === '';
  return <section aria-label={title} className="mt-4 space-y-1 border-t border-line pt-3 text-xs leading-relaxed text-muted wrap-anywhere">
    <p className="font-semibold text-ink">
      {title} · {targetLabel(target, t)}
    </p>
    {shared && <p>{t('Share with page translation', '与整页共用')}{profile && ' · ' + profile.modelId}</p>}
    {!shared && profile && <>
      <p>{profile.name} · {profile.modelId}</p>
      <p>{profile.baseUrl}</p>
    </>}
    {!shared && !profile && <p role="alert">{catalog.profiles.length
      ? t('Selection model unavailable. Choose a model in Advanced settings.', '划词模型不可用，请在高级设置中选择模型。')
      : t('Add a model under Models before translating.', '请先在「模型」中添加模型。')
    }</p>}
    {!page && <p>{t(
      'The panel shows any page-specific choices. For a single word, Transhin also sends its sentence when available. Your model service may charge for requests.',
      '可在面板核对当前页面的临时选择。查单词时会在能安全提取的情况下附带所在句，模型服务可能收费。',
    )}</p>}
  </section>;
}
