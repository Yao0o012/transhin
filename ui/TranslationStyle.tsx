import { useState } from 'react';
import { saveStyle, styles, type TranslationStyle } from '../translation/styles';
import { usePreferences } from './preferences';

type Translate = ReturnType<typeof usePreferences>['t'];

export function styleLabel(style: TranslationStyle, t: Translate) {
  return {
    general: t('General translation', '通用翻译'),
    technical: t('Technical documentation', '技术文档'),
    academic: t('Academic papers', '学术论文'),
    learning: t('Language learning', '语言学习'),
  }[style];
}

export function DefaultTranslationStyle() {
  const { t, defaultStyle } = usePreferences();
  const [draft, setDraft] = useState<{ id: TranslationStyle; revision: number }>();
  const [result, setResult] = useState<'pending' | 'saved' | 'conflict' | 'failed'>();
  const failed = result === 'failed' || result === 'conflict';
  // Keep the chosen radio checked while the storage event and save resolve in either order.
  const checked = draft && (failed || draft.revision === defaultStyle.revision) ? draft.id : defaultStyle.id;
  const descriptions = {
    general: t('Keep the meaning and tone in a natural, complete translation.', '忠实保留原意和语气，译文自然完整。'),
    technical: t('Keep terms consistent and preserve identifiers, parameters, conditions, negation and step order.',
      '统一术语，保留标识符、参数、前置条件、否定和操作顺序。'),
    academic: t('Preserve the argument, citations, numbers, units and qualifications without overstating conclusions.',
      '保留论证关系、引用、数量单位和限定语，不夸大结论。'),
    learning: t('Follow the original sentence and clause order as closely as readability allows.',
      '在译文通顺的前提下尽量贴近原句和分句顺序。'),
  };

  async function choose(style: TranslationStyle) {
    if (result === 'pending') return;
    setDraft({ id: style, revision: defaultStyle.revision });
    setResult('pending');
    try {
      const saved = await saveStyle(style, defaultStyle.revision);
      setResult(saved ? 'saved' : 'conflict');
    } catch {
      setResult('failed');
    }
  }

  return <fieldset className="border-t border-line py-6">
    <legend className="float-left font-semibold">{t('Default translation style', '默认翻译风格')}</legend>
    <div className="clear-both grid gap-3 pt-4 lg:grid-cols-2">
      {styles.map(id => <label key={id}
        className="flex cursor-pointer items-start gap-3 rounded-xl border border-line p-4 hover:bg-canvas
          has-checked:border-accent has-checked:bg-tint">
        <input type="radio" name="translation-style" className="mt-0.5 size-4 shrink-0 accent-accent"
          checked={id === checked} onChange={() => choose(id)}
          aria-labelledby={id + '-style'} aria-describedby={id + '-description'} />
        <span>
          <span className="font-medium" id={id + '-style'}>{styleLabel(id, t)}</span>
          <span className="mt-1 block text-xs leading-relaxed text-muted" id={id + '-description'}>{descriptions[id]}</span>
        </span>
      </label>)}
    </div>
    <p role="status" className="mt-2 text-xs text-muted">
      {result === 'pending' && t('Saving…', '正在保存…')}
      {result === 'saved' && checked === draft?.id && t('Style saved for new translations.', '风格已保存，下次翻译时生效。')}
      {result === 'conflict' && t('Style changed in another tab. Choose again.', '其他标签页已修改风格，请重新选择。')}
      {result === 'failed' && t('Unable to save the style. Try again.', '风格保存失败，请重试。')}
    </p>
    {draft && failed && <button className="mt-2 font-medium text-accent hover:underline"
      onClick={() => choose(draft.id)}>{t('Retry saving style', '重新保存风格')}</button>}
  </fieldset>;
}
