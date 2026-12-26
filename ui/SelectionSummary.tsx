import { useEffect, useState } from 'react';
import type { GlossarySummary } from '../glossary/entry';
import type { Catalog } from '../models/profile';
import { selectionChoice } from '../preferences';
import type { PromptChoices } from '../prompts/catalog';
import { pageRules, type PageChoice } from '../translation/protocol';
import { targetLabel } from './TargetLanguage';
import { styleLabel } from './TranslationStyle';
import { usePreferences } from './preferences';

export function useGlossarySummary(target: string) {
  const [saved, setSaved] = useState<{ target: string; summary: GlossarySummary | null }>();
  useEffect(() => {
    let version = 0;
    async function refresh() {
      const read = ++version;
      const summary = await chrome.runtime.sendMessage({ type: 'glossary.summary', target }).catch(() => null);
      if (read === version) setSaved({ target, summary });
    }
    function changed(changes: Record<string, chrome.storage.StorageChange>) {
      if (changes.glossary) void refresh();
    }
    chrome.storage.local.onChanged.addListener(changed);
    void refresh();
    return () => {
      version++;
      chrome.storage.local.onChanged.removeListener(changed);
    };
  }, [target]);
  return saved?.target === target ? saved.summary : undefined;
}

type Props = { count?: number; catalog: Catalog; page?: PageChoice; prompts?: PromptChoices | null };

export function SelectionSummary({ catalog, page, prompts, count }: Props) {
  const preferences = usePreferences();
  const { t, selectionProfileId } = preferences;
  const { id, target } = selectionChoice(preferences, catalog.defaultId, page);
  const profile = catalog.profiles.find(item => item.id === id);
  const title = t('Selection translation', '划词翻译');
  const shared = selectionProfileId === '';
  const style = page?.style ?? preferences.defaultStyle.id;
  const rules = prompts && pageRules(page ?? {}, style, prompts);
  const name = prompts?.choices.find(item => item.id === rules?.prompt?.id)?.name;
  const prompt = !shared ? t('Page prompt is not sent', '不发送整页提示词')
    : !rules ? t('Check the page prompt', '请核对整页提示词')
    : name ? t(`Sends prompt “${name}”`, `发送提示词「${name}」`)
    : t('No custom prompt', '不使用自定义提示词');
  return <section aria-label={title} className="mt-4 space-y-1 border-t border-line pt-3 text-xs leading-relaxed text-muted wrap-anywhere">
    <p className="font-semibold text-ink">
      {title} · {targetLabel(target, t)}
    </p>
    {page && shared && <p>{t('Share with page translation', '与整页共用')}{profile && ' · ' + profile.modelId}</p>}
    {(!page || !shared) && profile && <>
      <p>{profile.name} · {profile.modelId}</p>
      <p>{profile.baseUrl}</p>
    </>}
    {(!page || !shared) && !profile && <p role="alert">{catalog.profiles.length
      ? t('Selection model unavailable. Choose a model in Advanced settings.', '划词模型不可用，请在高级设置中选择模型。')
      : t('Add a model under Models before translating.', '请先在「模型」中添加模型。')
    }</p>}
    {profile && <>
      <p>{t('Phrases and passages', '短语与句段')} · {styleLabel(style, t)} · {prompt}</p>
      <p>{count == null
        ? t('Checking local glossary', '正在核对本地术语表')
        : t(`Local glossary · ${count} applicable ${count === 1 ? 'term' : 'terms'}`, `本地术语表 · ${count} 条适用`)}</p>
    </>}
    {!page && <p>{t(
      'The panel shows any page-specific choices. For a single word, Transhin also sends its sentence when available. Your model service may charge for requests.',
      '可在面板核对当前页面的临时选择。查单词时会在能安全提取的情况下附带所在句，模型服务可能收费。',
    )}</p>}
  </section>;
}
