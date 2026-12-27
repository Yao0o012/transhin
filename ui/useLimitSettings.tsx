import { useEffect, useState } from 'react';
import { usePreferences } from './preferences';

export function useLimitSettings<T extends Record<string, number | boolean | null>>(
  load: () => Promise<T>,
  defaults: T,
  storageKeys?: Record<keyof T, string>,
) {
  const { t } = usePreferences();
  const [limits, setLimits] = useState<T>();
  const [invalid, setInvalid] = useState<keyof T>();
  const [state, setState] = useState<'saved' | 'failed' | 'saving' | 'stale'>();
  useEffect(() => {
    void load().then(setLimits, () => setState('failed'));
  }, [load]);

  function readInteger(form: HTMLFormElement, name: keyof T & string) {
    const input = form.elements.namedItem(name) as HTMLInputElement;
    // The range and unit are supplied by each form. Reject exponential
    // notation even if the browser considers it a valid number.
    if (input.validity.valid && /^\d+$/.test(input.value) && Number.isSafeInteger(input.valueAsNumber)) {
      return input.valueAsNumber;
    }
    setInvalid(name);
    input.focus();
  }

  function edit() {
    setInvalid(undefined);
    setState(undefined);
  }

  async function save(form: HTMLFormElement, draft?: T) {
    if (!limits) return;
    setInvalid(undefined);
    setState('saving');
    try {
      const saved = await navigator.locks.request('performance-settings', async () => {
        const latest = await load();
        const patch: Record<string, number | boolean> = {};
        // Restoring defaults explicitly targets every field in this form.
        const next = draft ?? defaults;
        for (const key in next) {
          if (draft && next[key] === limits[key]) continue;
          if (latest[key] !== limits[key]) return;
          patch[storageKeys?.[key] ?? key] = next[key]!;
          latest[key] = next[key];
        }
        if (Object.keys(patch).length) await chrome.storage.local.set(patch);
        return latest;
      });
      if (!saved) return setState('stale');
      form.reset();
      setLimits(saved);
      setState('saved');
    } catch {
      setState('failed');
    }
  }

  async function reload(form: HTMLFormElement) {
    setState('saving');
    try {
      const latest = await load();
      form.reset();
      setLimits(latest);
      edit();
    } catch {
      setState('stale');
    }
  }

  const conflict = state === 'stale' && <div role="alert">
    {t('These settings changed in another window. Reload to discard this draft and review the saved values.',
      '其他窗口已更改这组设置。请重新读取已保存的值，当前表单的草稿将被丢弃。')}
    <button type="button" className="min-h-10 px-3 font-medium text-accent"
      onClick={event => void reload(event.currentTarget.form!)}>
      {t('Reload saved values', '重新读取已保存的值')}
    </button>
  </div>;

  return { limits, invalid, readInteger, state, edit, save, conflict };
}

export function LimitInput({ name, max, value, invalid, error, range }: {
  name: string; max: number; value: number | null; invalid: boolean; error: string; range?: string;
}) {
  return <input id={name} name={name} type="number" required min={1} max={max}
    key={value} defaultValue={value ?? ''} aria-invalid={invalid}
    aria-describedby={invalid ? error : range}
    className={`min-h-10 ${range ? 'w-28' : 'w-52'} rounded-xl border border-line bg-surface px-3`} />;
}
