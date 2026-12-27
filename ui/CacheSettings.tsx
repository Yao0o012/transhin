import { useEffect, useRef, useState } from 'react';
import type { CacheSummary } from '../cache/service';
import { usePreferences } from './preferences';

export function CacheSettings() {
  const { t } = usePreferences();
  const [summary, setSummary] = useState<CacheSummary | null>();
  const [pending, setPending] = useState<boolean | 'clear'>();
  const request = useRef(0);
  async function refresh(message: { type: string; enabled?: boolean } = { type: 'cache.summary' }) {
    const id = ++request.current;
    const next = await chrome.runtime.sendMessage(message).catch(() => null);
    if (id === request.current) setSummary(next ?? null);
  }
  async function change(action: boolean | 'clear') {
    if (action === 'clear' && !confirm(t('Delete all cached translations?', '清空全部缓存译文？'))) return;
    setPending(action);
    const message = action === 'clear' ? { type: 'cache.clear' } : { type: 'cache.toggle', enabled: action };
    await refresh(message);
    setPending(undefined);
  }
  useEffect(() => {
    function changed(message: { type: string }) {
      if (message?.type === 'cache.changed') void refresh();
    }
    chrome.runtime.onMessage.addListener(changed);
    void refresh();
    return () => chrome.runtime.onMessage.removeListener(changed);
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
    <p className="text-muted">{t(
      'Entries expire 7 days after saving. The 100,000,000-byte limit counts the UTF-8 size of serialized keys and values. Disk usage may differ. The browser may remove entries earlier.',
      '译文自写入起保留 7 天。上限为 100,000,000 字节，按键和值序列化后的 UTF-8 大小计算。实际磁盘占用可能不同，浏览器可能提前回收。',
    )}</p>
    <div className="flex flex-wrap items-center justify-between gap-2">
      {summary?.usage && <p role="status">{t(
        `${summary.usage.count} ${summary.usage.count === 1 ? 'entry' : 'entries'} · ${summary.usage.bytes} bytes`,
        `${summary.usage.count} 条 · ${summary.usage.bytes} 字节`,
      )}</p>}
      <button type="button" className="rounded-lg border border-line px-3 py-2 hover:bg-canvas"
        disabled={!summary || pending !== undefined} onClick={() => void change('clear')}>
        {t('Clear cache', '清空缓存')}
      </button>
    </div>
    {summary?.action && <p role={summary.action.endsWith('Failed') ? 'alert' : 'status'}>{{
      enabled: t('Cache turned on.', '缓存已开启。'),
      disabled: t('Cache turned off.', '缓存已关闭。'),
      cleared: t('Cache cleared.', '缓存已清空。'),
      toggleFailed: summary.enabled
        ? t('Could not turn off the cache. It remains on. Try again.', '关闭缓存失败。缓存仍然开启，请重试。')
        : t('Could not turn on the cache. It remains off. Try again.', '开启缓存失败。缓存仍然关闭，请重试。'),
      clearFailed: t('Could not clear the cache. Try clearing it again.', '缓存清空失败。请再次尝试清空。'),
      readFailed: t('Could not read the cache. Check browser storage and try again.', '读取缓存失败。请检查浏览器存储后重试。'),
      writeFailed: t('Could not write to the cache. Free up space and try again.', '写入缓存失败。请释放存储空间后重试。'),
    }[summary.action]}</p>}
    {summary && !summary.usage && <p role="alert">{t(
      'Cannot open the cache database. Check browser storage and reopen settings.',
      '无法打开缓存数据库，请检查浏览器存储后重新打开设置。',
    )}</p>}
    {summary === null && <p role="alert">{t('Cannot read the cache. Reopen settings to retry.', '无法读取缓存，请重新打开设置重试。')}</p>}
  </section>;
}
