import { useEffect, useState } from 'react';
import type { DocumentAddress } from '../translation/protocol';
import type { Usage } from '../usage/service';
import type { Tokens } from '../usage/tokens';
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

  function counter(label: string, { input, output, unsplit }: Tokens) {
    const total = (input ?? 0) + (output ?? 0) + (unsplit ?? 0);
    const details = [];
    if (input !== undefined && output !== undefined) {
      details.push(t(`Input ${input} · Output ${output}`, `输入 ${input} · 输出 ${output}`));
    }
    if (unsplit !== undefined) details.push(t(`Unsplit ${unsplit}`, `未拆分 ${unsplit}`));
    return <section aria-label={label} className="flex flex-wrap justify-between gap-x-2">
      <h2 className="font-semibold">{label}</h2>
      <strong className="tabular-nums">{t(`${total} tokens`, `${total} Token`)}</strong>
      {details.length > 0 && <p className="w-full text-muted tabular-nums">{details.join(' · ')}</p>}
    </section>;
  }
  if (usage === undefined) return null;
  return <div className={panel
    ? 'mt-3 space-y-2 border-t border-line pt-3 text-xs'
    : 'panel p-6'}>
    {usage === null && <p>{t('Usage unavailable.', '暂时无法读取用量。')}</p>}
    {usage?.page && counter(t('This page', '本页'), usage.page)}
    {usage && counter(t('Today', '今日'), usage.today)}
    <p className="text-muted">{t('Service-reported usage · page translation', '整页翻译 · 服务报告用量')}</p>
    {!panel && <p className="mt-2 text-muted">{t(
      'Unsplit tokens count toward the total. Missing reports are excluded. Sent requests can still be billed if you leave the page or the translation fails.',
      '未拆分用量计入合计。未报告的用量未计入。即使离开页面或翻译失败，已发送的请求也可能收费。',
    )}</p>}
  </div>;
}
