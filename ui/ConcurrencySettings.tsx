import { defaultConcurrency } from '../models/concurrency';
import { usePreferences } from './preferences';

export function ConcurrencySettings() {
  const { t } = usePreferences();
  const { cloud, local } = defaultConcurrency;
  return (
    <section className="panel space-y-3 p-6">
      <h2 className="font-semibold">{t('Concurrent translations per model profile', '每份模型配置的并发上限')}</h2>
      <p className="tabular-nums">{t(`Cloud ${cloud} · Local ${local}`, `云端 ${cloud} 路 · 本机 ${local} 路`)}</p>
      <p className="leading-relaxed text-muted">{t(
        'Page translations, selections, retries and sample translations share these limits across all windows. Requests from separate profiles can add up, even for the same account.',
        '所有窗口的整页翻译、划词、重试和试译共用同一配置的名额。同一账户保存为多份配置时，并发请求可能叠加。',
      )}</p>
    </section>
  );
}
