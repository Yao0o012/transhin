import { useEffect, useState } from 'react';
import type { DocumentAddress } from '../translation/protocol';
import type { Usage } from '../usage/service';
import { availableTokens, defaultTokenLimits, usedTokens, type ScopeUsage } from '../usage/limits';
import { usePreferences } from './preferences';

function localDate(timestamp: number, time = false) {
  const date = new Date(timestamp);
  const two = (number: number) => String(number).padStart(2, '0');
  const day = `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
  return time ? `${day} ${two(date.getHours())}:${two(date.getMinutes())}` : day;
}

function CacheStatus({ incognito }: { incognito: boolean }) {
  const { t } = usePreferences();
  const [enabled, setEnabled] = useState<boolean | null>();
  useEffect(() => {
    if (incognito) return;
    let pending = true;
    function changed(changes: Record<string, chrome.storage.StorageChange>) {
      if (!changes.cacheEnabled) return;
      pending = false;
      setEnabled(changes.cacheEnabled.newValue !== false);
    }
    chrome.storage.local.onChanged.addListener(changed);
    chrome.storage.local.get('cacheEnabled').then(
      result => { if (pending) setEnabled(result.cacheEnabled !== false); },
      () => { if (pending) setEnabled(null); },
    );
    return () => {
      pending = false;
      chrome.storage.local.onChanged.removeListener(changed);
    };
  }, [incognito]);
  if (incognito) return t('Local cache off in Incognito', '无痕窗口不使用本地缓存');
  if (enabled === undefined) return null;
  if (enabled === null) return t('Local cache status unavailable', '无法读取本地缓存状态');
  return enabled ? t('Local cache on', '本地缓存已开启') : t('Local cache off', '本地缓存已关闭');
}

export function UsageSummary({ panel = false, address }: { panel?: boolean; address?: DocumentAddress }) {
  const { t } = usePreferences();
  const [usage, setUsage] = useState<Usage | null>();
  useEffect(() => {
    let version = 0;
    let timer: number | undefined;
    const current = panel ? chrome.windows.getCurrent().catch(() => undefined) : undefined;
    async function refresh() {
      const read = ++version;
      const windowId = (await current)?.id;
      const value: Usage | null = await chrome.runtime.sendMessage({ type: 'usage.read', address, windowId }).catch(() => null);
      if (version !== read) return;
      setUsage(value ?? null);
      window.clearTimeout(timer);
      if (value) timer = window.setTimeout(refresh, value.refreshAt - value.calendar.now);
    }
    function changed(changes: Record<string, chrome.storage.StorageChange>) {
      if (changes.usage || changes.usageReservations || Object.keys(defaultTokenLimits).some(name => changes[name])
        || (address && Object.keys(changes).some(name =>
        name.startsWith(`usage:${address.tabId}:${address.documentId}:`)))) void refresh();
    }
    chrome.storage.onChanged.addListener(changed);
    window.addEventListener('focus', refresh);
    void refresh();
    return () => {
      window.removeEventListener('focus', refresh);
      window.clearTimeout(timer);
      version++;
      chrome.storage.onChanged.removeListener(changed);
    };
  }, [address, panel]);

  function source(count?: number) {
    return count ? t(` (${count} estimated)`, `（含估算 ${count}）`) : '';
  }
  function counter(scope: 'page' | 'today', tokens: ScopeUsage, limit: number | false) {
    const label = scope === 'page' ? t('This page', '本页') : t('Today', '今日');
    const { input, output, unsplit, estimatedInput, estimatedOutput, reserved } = tokens;
    const { pages = 0, paragraphs = 0, calls = 0, selections = 0, samples = 0 } = tokens;
    const { queries = 0, hits = 0 } = tokens;
    const total = usedTokens(tokens);
    const details = [];
    if (input !== undefined && output !== undefined) {
      details.push(t(`Input ${input}`, `输入 ${input}`) + source(estimatedInput));
      details.push(t(`Output ${output}`, `输出 ${output}`) + source(estimatedOutput));
    }
    if (unsplit !== undefined) details.push(t(`Unsplit ${unsplit}`, `未拆分 ${unsplit}`));
    return <section aria-label={label} className="flex flex-wrap justify-between gap-x-2">
      <h2 className="font-semibold">{label}</h2>
      <strong className="tabular-nums">{t(`${total} tokens`, `${total} Token`)}</strong>
      {scope === 'today' && usage && <p className="w-full text-muted tabular-nums">
        {localDate(usage.calendar.day)} · {t(
          `Resets ${localDate(usage.calendar.resetAt, true)} local time`,
          `本机时间 ${localDate(usage.calendar.resetAt, true)} 重置`,
        )}
      </p>}
      {details.length > 0 && <p className="w-full text-muted tabular-nums">{details.join(' · ')}</p>}
      <p className="w-full text-muted tabular-nums">
        {scope === 'today' && t(`Pages ${pages} · `, `页面 ${pages} 页 · `)}
        {t(`Paragraphs ${paragraphs}`, `整页译文 ${paragraphs} 段`)} · {t(`Model requests ${calls}`, `模型请求 ${calls} 次`)} · {t(`Successful selections ${selections}`, `划词成功 ${selections} 次`)}
        {scope === 'today' && t(` · Test translations ${samples}`, ` · 试译 ${samples} 次`)}
      </p>
      <p className="w-full text-muted tabular-nums">
        {queries || hits ? t(`Cache hits ${hits} · Queries ${queries}`, `缓存命中 ${hits} 次 · 查询 ${queries} 项`)
          : t('No cache queries', '无缓存查询')}
      </p>
      <p className="w-full text-muted tabular-nums">
        {t(`Reserved ${reserved}`, `预留 ${reserved}`)} · {limit === false ? t('Limit off', '上限已关闭')
          : t(`Limit ${limit} · Available ${availableTokens(limit, tokens)}`,
            `上限 ${limit} · 可用 ${availableTokens(limit, tokens)}`)}
      </p>
      {limit !== false && total > limit && <p className="w-full font-semibold tabular-nums">
        {t(`Over by ${total - limit} tokens`, `超出 ${total - limit} Token`)}
      </p>}
    </section>;
  }
  if (usage === undefined) return null;
  const estimated = [usage?.page, usage?.today].some(tokens => tokens?.estimatedInput || tokens?.estimatedOutput);
  return <div className={panel
    ? 'mt-3 space-y-2 border-t border-line pt-3 text-xs'
    : 'panel p-6'}>
    {usage === null && <p role="status">{t(
      'Usage storage unavailable. Statistics may be incomplete. Try again later.',
      '用量存储异常，统计可能不完整。请稍后重试。',
    )}</p>}
    {panel && usage && <p className="text-muted"><CacheStatus incognito={usage.incognito} /></p>}
    {usage?.page && counter('page', usage.page, usage.limits.limitPage && usage.limits.pageTokenLimit)}
    {usage && counter('today', usage.today, usage.limits.limitDay && usage.limits.dailyTokenLimit)}
    {(!panel || usage?.incognito) && <p className="text-muted">{t(
      'Incognito windows share a temporary total. Regular windows count separately. Combined usage may exceed one daily limit.',
      '无痕窗口共享临时用量，与普通窗口分开计算。两者合计可能超过一份每日上限。',
    )}</p>}
    {usage && <p className="text-muted">{estimated ? t(
      'Missing counts are estimated locally. Actual charges may differ.',
      '服务未报告的用量由本机估算，实际费用以服务账单为准。',
    ) : t('Service-reported usage', '服务报告用量')}</p>}
    {(usage?.page?.projectedOutput || usage?.today.projectedOutput) && <p className="text-muted">{t(
      'Some replies had no text or output count. Estimates for these requests may be high. Statistics may be incomplete.',
      '部分请求未收到输出文本或输出用量，按发送前的预估计入，结果可能偏高。统计可能不完整。',
    )}</p>}
    {!panel && <p className="mt-2 text-muted">{t(
      'Unsplit tokens count toward the total. Sent requests can still be billed if you leave the page or the translation fails.',
      '未拆分用量计入合计。即使离开页面或翻译失败，已发送的请求也可能收费。',
    )}</p>}
  </div>;
}
