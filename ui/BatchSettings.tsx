import { useEffect, useState } from 'react';
import { defaultBatchLimits, loadBatchLimits, validBatchLimit, type BatchLimits } from '../translation/batch';
import { usePreferences } from './preferences';

const fields = ['batchParagraphs', 'batchCodePoints'] as const;

export function BatchSettings() {
  const { t } = usePreferences();
  const [limits, setLimits] = useState<BatchLimits>();
  const [invalid, setInvalid] = useState<keyof BatchLimits>();
  const [state, setState] = useState<'saved' | 'failed' | 'saving'>();
  useEffect(() => {
    void loadBatchLimits().then(setLimits, () => setState('failed'));
  }, []);

  async function save(next: BatchLimits, form: HTMLFormElement) {
    setInvalid(undefined);
    setState('saving');
    try {
      await chrome.storage.local.set(next);
      // Clear unsaved edits even when the saved limits were already the defaults.
      form.reset();
      setLimits(next);
      setState('saved');
    } catch {
      setState('failed');
    }
  }

  if (!limits) return state === 'failed' ? <p role="alert">{t('Could not load batch settings.', '无法读取批量设置。')}</p> : null;
  return (
    <form className="panel space-y-4 p-6" noValidate onChange={() => {
      setInvalid(undefined);
      setState(undefined);
    }} onSubmit={event => {
      event.preventDefault();
      const next = { ...limits };
      for (const name of fields) {
        const input = event.currentTarget.elements.namedItem(name) as HTMLInputElement;
        if (!/^\d+$/.test(input.value) || !validBatchLimit(name, input.valueAsNumber)) {
          setInvalid(name);
          input.focus();
          return;
        }
        next[name] = input.valueAsNumber;
      }
      void save(next, event.currentTarget);
    }}>
      <h2 className="font-semibold">{t('Page translation batches', '整页翻译批量')}</h2>
      <p className="text-muted">{t(
        'Limits apply to the next batch. Longer paragraphs are sent whole. The service can read every group in a batch, even though it is asked to use context only within each group.',
        '下次选批时生效，超长段落会完整单发。模型只应参考同组上下文，但服务可以看到同批的全部内容。',
      )}</p>
      <fieldset disabled={state === 'saving'} className="space-y-4">
        {fields.map(name => (
          <div key={name} className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <label htmlFor={name}>{name === 'batchParagraphs' ? t('Paragraphs per batch', '每批段数')
                : t('Unicode code points per batch', '每批 Unicode 码点数')}</label>
              <span id={name + '-range'} className="ml-2 text-muted">1–{defaultBatchLimits[name]}</span>
            </div>
            <input id={name} name={name} type="number" required min={1} max={defaultBatchLimits[name]}
              key={limits[name]} defaultValue={limits[name]} aria-invalid={invalid === name}
              aria-describedby={invalid === name ? 'batch-error' : name + '-range'}
              className="min-h-10 w-28 rounded-xl border border-line bg-surface px-3" />
          </div>
        ))}
        {invalid && <p role="alert" id="batch-error">{t(
          `Enter a whole number from 1 to ${defaultBatchLimits[invalid]}.`,
          `请输入 1 到 ${defaultBatchLimits[invalid]} 之间的整数。`,
        )}</p>}
        <div className="flex flex-wrap items-center gap-4">
          <button className="primary">{t('Save batch settings', '保存批量设置')}</button>
          <button type="button" onClick={event => void save(defaultBatchLimits, event.currentTarget.form!)}>{t('Restore batch defaults', '恢复默认批量')}</button>
        </div>
      </fieldset>
      {state === 'saved' && <p role="status">{t('Batch settings saved', '已保存批量设置')}</p>}
      {state === 'failed' && <p role="alert">{t('Could not save batch settings. Try again.', '无法保存批量设置，请重试。')}</p>}
    </form>
  );
}
