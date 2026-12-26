import { useEffect, useState } from 'react';
import { defaultConcurrency, loadConcurrency, validConcurrency, type Concurrency } from '../models/concurrency-limits';
import { usePreferences } from './preferences';

const fields = ['cloud', 'local'] as const;

export function ConcurrencySettings() {
  const { t } = usePreferences();
  const [limits, setLimits] = useState<Concurrency>();
  const [invalid, setInvalid] = useState<keyof Concurrency>();
  const [state, setState] = useState<'saved' | 'failed' | 'saving'>();

  useEffect(() => {
    void loadConcurrency().then(setLimits, () => setState('failed'));
  }, []);

  async function save(next: Concurrency, form: HTMLFormElement) {
    setInvalid(undefined);
    setState('saving');
    try {
      await chrome.storage.local.set({ cloudConcurrency: next.cloud, localConcurrency: next.local });
      form.reset();
      setLimits(next);
      setState('saved');
    } catch {
      setState('failed');
    }
  }

  if (!limits) return state === 'failed' ? <p role="alert">{t('Could not load concurrency settings.', '无法读取并发设置。')}</p> : null;
  const { cloud, local } = limits;
  return (
    <form className="panel space-y-4 p-6" noValidate onChange={() => {
      setState(undefined);
      setInvalid(undefined);
    }} onSubmit={event => {
      event.preventDefault();
      const next = { ...limits };
      for (const name of fields) {
        const input = event.currentTarget.elements.namedItem(name) as HTMLInputElement;
        if (!/^\d+$/.test(input.value) || !validConcurrency(input.valueAsNumber)) {
          setInvalid(name);
          input.focus();
          return;
        }
        next[name] = input.valueAsNumber;
      }
      void save(next, event.currentTarget);
    }}>
      <h2 className="font-semibold">{t('Concurrent translations per model profile', '每份模型配置的并发上限')}</h2>
      <p className="tabular-nums">{t(`Cloud ${cloud} · Local ${local}`, `云端 ${cloud} 路 · 本机 ${local} 路`)}</p>
      <p className="leading-relaxed text-muted">{t(
        'Page translations, selections, retries and sample translations share these limits across all windows. Requests from separate profiles can add up, even for the same account.',
        '所有窗口的整页翻译、划词、重试和试译共用同一配置的名额。同一账户保存为多份配置时，并发请求可能叠加。',
      )}</p>
      <fieldset disabled={state === 'saving'} className="space-y-4">
        {fields.map(name => (
          <div key={name} className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <label htmlFor={name}>{name === 'cloud' ? t('Cloud requests', '云端并发数') : t('Local requests', '本机并发数')}</label>
              <span id={name + '-range'} className="ml-2 text-muted">{t('1–8 at a time', '1–8 路')}</span>
            </div>
            <input id={name} name={name} type="number" required min={1} max={8}
              key={limits[name]} defaultValue={limits[name]} aria-invalid={invalid === name}
              aria-describedby={invalid === name ? 'concurrency-error' : name + '-range'}
              className="min-h-10 w-28 rounded-xl border border-line bg-surface px-3" />
          </div>
        ))}
        {invalid && <p role="alert" id="concurrency-error">{t(
          'Enter a whole number from 1 to 8.', '请输入 1 到 8 之间的整数。',
        )}</p>}
        <div className="flex flex-wrap items-center gap-4">
          <button className="primary">{t('Save concurrency settings', '保存并发设置')}</button>
          <button type="button" onClick={event => void save(defaultConcurrency, event.currentTarget.form!)}>{t('Restore concurrency defaults', '恢复默认并发数')}</button>
        </div>
      </fieldset>
      {state === 'saved' && <p role="status">{t('Concurrency settings saved', '已保存并发设置')}</p>}
      {state === 'failed' && <p role="alert">{t('Could not save concurrency settings. Try again.', '无法保存并发设置，请重试。')}</p>}
    </form>
  );
}
