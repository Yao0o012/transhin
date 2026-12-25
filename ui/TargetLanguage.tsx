import { useEffect, useState } from 'react';
import { targets } from '../translation/targets';
import { usePreferences } from './preferences';

export function targetLabel(value: string, t: ReturnType<typeof usePreferences>['t']) {
  const item = targets.find(item => item.name === value);
  return item ? t(item.name, item.zh) : value;
}

type Props = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onDraftChange?: (dirty: boolean) => void;
};

export function TargetLanguage({ label, value, onChange, onDraftChange }: Props) {
  const { t } = usePreferences();
  const preset = targets.some(item => item.name === value);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(preset ? '' : value);
  useEffect(() => {
    setEditing(false);
    setDraft(preset ? '' : value);
  }, [value, preset]);

  const dirty = (editing || !preset) && draft.trim() !== value;
  useEffect(() => {
    onDraftChange?.(dirty);
  }, [dirty, onDraftChange]);

  return <div className="min-w-0 space-y-2">
    <select aria-label={label} value={editing || !preset ? '' : value}
      className="min-h-10 w-full rounded-xl border border-line bg-surface px-3"
      onChange={event => {
        const next = event.target.value;
        setEditing(!next);
        if (next) onChange(next);
      }}>
      {targets.map(({ name, zh }) => <option key={name} value={name}>{t(name, zh)}</option>)}
      <option value="">{t('Custom…', '自定义…')}</option>
    </select>
    {(editing || !preset) && <form className="flex gap-2" onSubmit={event => {
      event.preventDefault();
      const next = draft.trim();
      if (next) {
        setEditing(false);
        setDraft(next);
        onChange(next);
      }
    }}>
      <input aria-label={t('Custom language', '自定义语言')} value={draft} maxLength={80}
        className="min-h-10 min-w-0 flex-1 rounded-xl border border-line bg-surface px-3"
        placeholder={t('e.g. Icelandic', '例如：冰岛语')} onChange={event => setDraft(event.target.value)} />
      <button disabled={!draft.trim() || draft === value} type="submit"
        className="rounded-xl bg-tint px-3 font-medium text-accent hover:underline disabled:opacity-50">
        {t('Apply', '应用')}
      </button>
    </form>}
  </div>;
}
