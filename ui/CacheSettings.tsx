import { useEffect, useState } from 'react';
import type { CacheSummary } from '../cache/service';
import { usePreferences } from './preferences';

export function CacheSettings() {
  const { t } = usePreferences();
  const [summary, setSummary] = useState<CacheSummary | null>();
  const [pending, setPending] = useState<boolean | 'clear'>();
  async function change(action: boolean | 'clear') {
    if (action === 'clear' && !confirm(t('Delete all cached translations?', '清空全部缓存译文？'))) return;
    setPending(action);
    const message = action === 'clear' ? { type: 'cache.clear' } : { type: 'cache.toggle', enabled: action };
    const next = await chrome.runtime.sendMessage(message).catch(() => null);
    setSummary(next);
    setPending(undefined);
  }
  useEffect(() => {
    void chrome.runtime.sendMessage({ type: 'cache.summary' }).then(setSummary, () => setSummary(null));
  }, []);
  if (summary === undefined) return <p role="status">{t('Reading cache settings…', '正在读取缓存设置…')}</p>;
  return <section className="panel space-y-3 p-6">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <label className="flex items-center gap-2 font-semibold">
        <input type="checkbox" className="size-4 accent-accent" checked={typeof pending === 'boolean' ? pending : !!summary?.enabled}
          disabled={!summary || pending !== undefined} onChange={event => void change(event.target.checked)} />
        {t('Local translation cache', '本地译文缓存')}
      </label>
      <span className="text-muted">{t('7 days · 100 MB', '7 天 · 100 MB')}</span>
    </div>
    <p className="text-muted">{t(
      'Translations can contain sensitive text. Only regular windows use this cache. Turning it off keeps unexpired entries.',
      '译文可能含敏感内容。仅普通窗口使用此缓存。关闭后保留尚未过期的记录。',
    )}</p>
    <div className="flex flex-wrap items-center justify-between gap-2">
      {summary && <p role="status">{t(
        `${summary.count} ${summary.count === 1 ? 'entry' : 'entries'} · ${summary.bytes} bytes`,
        `${summary.count} 条 · ${summary.bytes} 字节`,
      )}</p>}
      <button type="button" className="rounded-lg border border-line px-3 py-2 hover:bg-canvas"
        disabled={!summary || pending !== undefined} onClick={() => void change('clear')}>
        {t('Clear cache', '清空缓存')}
      </button>
    </div>
    {summary === null && <p role="alert">{t('Cannot read the cache. Reopen settings to retry.', '无法读取缓存，请重新打开设置重试。')}</p>}
  </section>;
}
