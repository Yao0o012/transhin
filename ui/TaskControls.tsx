import { useEffect, useRef, useState } from 'react';
import { progressChannel, type DocumentAddress, type TaskAction, type TaskProgress } from '../translation/protocol';
import { modelAdvice } from './modelAdvice';
import { usePreferences } from './preferences';

type Props = {
  page: DocumentAddress;
  articleId: number;
  onArticleChange: () => void;
  pending: boolean;
  onRestore: () => void;
};

export function TaskControls({ page: { tabId, documentId }, articleId, onArticleChange, pending, onRestore }: Props) {
  const { t } = usePreferences();
  const [progress, setProgress] = useState<TaskProgress>();
  const channel = useRef<chrome.runtime.Port | null>(null);
  useEffect(() => {
    const port = chrome.tabs.connect(tabId, { documentId, name: progressChannel(articleId) });
    channel.current = port;
    port.onMessage.addListener((value: TaskProgress) => setProgress(value));
    port.onDisconnect.addListener(() => {
      channel.current = null;
      onArticleChange();
    });
    return () => port.disconnect();
  }, [tabId, documentId, articleId]);

  function send(action: TaskAction) {
    channel.current?.postMessage(action);
  }
  const paused = progress?.phase === 'paused';
  return <section className="space-y-3">
    {progress && <Progress {...progress} />}
    {(progress?.phase === 'running' || paused) && <div className="flex gap-2">
      <button className="primary flex-1" disabled={pending} onClick={() => send(paused ? 'resume' : 'pause')}>
        {paused ? t('Resume', '继续') : t('Pause', '暂停')}
      </button>
      <button className="flex-1 rounded-xl border border-line font-semibold hover:bg-tint"
        disabled={pending} onClick={() => send('cancel')}>{t('Cancel', '取消')}</button>
    </div>}
    {progress && <p className="text-xs leading-relaxed text-muted">
      {t('Requests already sent may still incur charges.', '已发出的请求仍可能产生费用。')}
    </p>}
    <button className="w-full rounded-xl border border-line p-2 font-medium hover:bg-tint"
      disabled={pending} onClick={onRestore}>{t('Restore original', '恢复原文')}</button>
  </section>;
}

function Progress({ phase, waiting, waitingForSettlement, stabilizing, issue, limit, total, completed, failed, skipped, pending }: TaskProgress) {
  const { t } = usePreferences();
  const settling = t('Waiting for text to settle', '等待正文稳定');
  const title = {
    running: !pending && stabilizing ? settling
      : !pending ? t('Waiting for new text', '等待新正文')
      : waitingForSettlement ? t('Waiting for token settlement', '等待用量结算')
      : waiting ? t('Waiting to retry', '正在等待重试') : t('Translating', '正在翻译'),
    paused: t('Paused', '已暂停'),
    cancelled: issue ? t('Stopped', '已停止') : t('Cancelled', '已取消'),
  };
  const host = issue && new URL(issue.model.baseUrl).host;
  const advice = {
    rules: t('Translation rules changed. Check your choices, then retranslate or restore the original.',
      '翻译规则已更改。请核对选择后重新翻译，或恢复原文。'),
    changed: t('The model settings changed. Confirm your selection to retranslate.', '模型配置已更改，请确认选择后重新翻译。'),
    ...modelAdvice(t),
    permission: t(`Access to ${host} was unavailable. After granting access, restore the original and start again.`,
      `任务因缺少 ${host} 的访问权限而停止。授权后，请恢复原文并重新发起翻译。`),
  };
  const processed = total - pending;
  return <div className="space-y-2 tabular-nums">
    <div className="flex items-center justify-between font-semibold">
      <h2>{title[phase]}</h2>
      <span className="text-xs text-muted">{processed} / {total}</span>
    </div>
    {stabilizing && (pending > 0 || phase === 'paused') && <p className="text-xs text-muted">{settling}</p>}
    {phase === 'paused' && limit && <p role="alert" className="rounded-lg bg-tint px-3 py-2 text-xs leading-relaxed">
      {'storage' in limit ? t(
        'Usage storage unavailable. Statistics may be incomplete. Resume to check again.',
        '用量存储异常，统计可能不完整。点击「继续」重新核对。',
      ) : <>
      {limit.page && limit.today ? t('Page and daily limits paused translation.', '已因单页和每日额度不足暂停。')
        : limit.page ? t('Page limit paused translation.', '已因单页额度不足暂停。')
        : t('Daily limit paused translation.', '已因每日额度不足暂停。')}
      {' '}{t(`Next request needs ${limit.required} tokens (estimate at pause). Resume to check again.`,
        `暂停时预计下次请求需要 ${limit.required} Token。点击「继续」重新核对。`)}
      {' '}<a className="font-semibold text-accent underline" href={chrome.runtime.getURL('options.html#usage')}
        target="_blank" rel="noreferrer">{t('Adjust token limits', '调整额度')}</a>
      </>}
    </p>}
    {issue && <p role="alert" className="rounded-lg bg-tint px-3 py-2 text-xs leading-relaxed wrap-anywhere">
      <strong>{issue.model.modelId}</strong> · {advice[issue.code]} {['auth', 'quota'].includes(issue.code) && t('Test again in Settings.', '请在设置中重新试译。')}
    </p>}
    {total > 0 && <div role="progressbar" aria-label={t('Paragraphs processed', '已处理段落')}
      aria-valuenow={processed} aria-valuemin={0} aria-valuemax={total}
      className="h-1.5 overflow-hidden rounded-full bg-tint">
      <div className="h-full rounded-full bg-accent" style={{ width: `${100 * processed / total}%` }} />
    </div>}
    <div role="status" className="flex flex-wrap justify-between gap-1 text-xs text-muted">
      <span>{t(`${completed} completed`, `已完成 ${completed}`)}</span>
      <span>{t(`${failed} failed`, `失败 ${failed}`)}</span>
      {skipped > 0 && <span>{t(`${skipped} skipped`, `跳过 ${skipped}`)}</span>}
      <span>{phase === 'cancelled'
        ? t(`${pending} cancelled`, `已取消 ${pending}`)
        : t(`${pending} pending`, `待处理 ${pending}`)}</span>
    </div>
    {skipped > 0 && <p className="text-xs leading-relaxed text-muted">
      {t('Edited, hidden or removed text is skipped. New versions count separately.',
        '原文改写、隐藏或删除后，旧版本计为跳过。稳定后的新版本单独计数。')}
    </p>}
  </div>;
}
