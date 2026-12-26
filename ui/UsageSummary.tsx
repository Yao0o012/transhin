import { useEffect, useState } from 'react';
import type { DocumentAddress } from '../translation/protocol';
import type { Usage } from '../usage/service';
import type { UsageTotals } from '../usage/tokens';
import { usePreferences } from './preferences';

export function UsageSummary({ panel = false, address }: { panel?: boolean; address?: DocumentAddress }) {
  const { t } = usePreferences();
  const [usage, setUsage] = useState<Usage | null>();
  useEffect(() => {
    let version = 0;
    async function refresh() {
      const read = ++version;
      const value = await chrome.runtime.sendMessage({ type: 'usage.read', address }).catch(() => null);
      if (version === read) setUsage(value ?? null);
    }
    function changed(changes: Record<string, chrome.storage.StorageChange>) {
      if (changes.usage || (address && Object.keys(changes).some(name =>
        name.startsWith(`usage:${address.tabId}:${address.documentId}:`)))) void refresh();
    }
    chrome.storage.onChanged.addListener(changed);
    void refresh();
    return () => {
      version++;
      chrome.storage.onChanged.removeListener(changed);
    };
  }, [address]);

  function source(count?: number) {
    return count ? t(` (${count} estimated)`, `（含估算 ${count}）`) : '';
  }
  function counter(scope: 'page' | 'today', tokens: UsageTotals) {
    const label = scope === 'page' ? t('This page', '本页') : t('Today', '今日');
    const { input, output, unsplit, estimatedInput, estimatedOutput, calls = 0, selections = 0, samples = 0 } = tokens;
    const total = (input ?? 0) + (output ?? 0) + (unsplit ?? 0);
    const details = [];
    if (input !== undefined && output !== undefined) {
      details.push(t(`Input ${input}`, `输入 ${input}`) + source(estimatedInput));
      details.push(t(`Output ${output}`, `输出 ${output}`) + source(estimatedOutput));
    }
    if (unsplit !== undefined) details.push(t(`Unsplit ${unsplit}`, `未拆分 ${unsplit}`));
    return <section aria-label={label} className="flex flex-wrap justify-between gap-x-2">
      <h2 className="font-semibold">{label}</h2>
      <strong className="tabular-nums">{t(`${total} tokens`, `${total} Token`)}</strong>
      {details.length > 0 && <p className="w-full text-muted tabular-nums">{details.join(' · ')}</p>}
      <p className="w-full text-muted tabular-nums">
        {t(`Model requests ${calls}`, `模型请求 ${calls} 次`)} · {t(`Successful selections ${selections}`, `划词成功 ${selections} 次`)}
        {scope === 'today' && t(` · Test translations ${samples}`, ` · 试译 ${samples} 次`)}
      </p>
    </section>;
  }
  if (usage === undefined) return null;
  const estimated = [usage?.page, usage?.today].some(tokens => tokens?.estimatedInput || tokens?.estimatedOutput);
  return <div className={panel
    ? 'mt-3 space-y-2 border-t border-line pt-3 text-xs'
    : 'panel p-6'}>
    {usage === null && <p>{t('Usage unavailable.', '暂时无法读取用量。')}</p>}
    {usage?.page && counter('page', usage.page)}
    {usage && counter('today', usage.today)}
    <p className="text-muted">{estimated ? t(
      'Missing counts are estimated locally. Actual charges may differ.',
      '服务未报告的用量由本机估算，实际费用以服务账单为准。',
    ) : t('Service-reported usage', '服务报告用量')}</p>
    {(usage?.page?.projectedOutput || usage?.today.projectedOutput) && <p className="text-muted">{t(
      'Some replies had no text or output count. Estimates for these requests may be high.',
      '部分请求未收到输出文本或输出用量，按发送前的预估计入，结果可能偏高。',
    )}</p>}
    {!panel && <p className="mt-2 text-muted">{t(
      'Unsplit tokens count toward the total. Sent requests can still be billed if you leave the page or the translation fails.',
      '未拆分用量计入合计。即使离开页面或翻译失败，已发送的请求也可能收费。',
    )}</p>}
  </div>;
}
