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

  return { limits, invalid, setInvalid, state, edit, save, conflict };
}
