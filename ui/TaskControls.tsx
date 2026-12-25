import { useEffect, useRef, useState } from 'react';
import type { TaskAction, TaskProgress } from '../translation/protocol';
import { usePreferences } from './preferences';

type Props = {
  tabId: number;
  pending: boolean;
  onRestore: () => void;
};

export function TaskControls({ tabId, pending, onRestore }: Props) {
  const { t } = usePreferences();
  const [progress, setProgress] = useState<TaskProgress>();
  const channel = useRef<chrome.runtime.Port | null>(null);
  useEffect(() => {
    const port = chrome.tabs.connect(tabId, { frameId: 0, name: 'progress' });
    channel.current = port;
    port.onMessage.addListener((value: TaskProgress) => setProgress(value));
    return () => port.disconnect();
  }, [tabId]);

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
    {progress && progress.phase !== 'finished' && <p className="text-xs leading-relaxed text-muted">
      {t('Requests already sent may still incur charges.', '已发出的请求仍可能产生费用。')}
    </p>}
    <button className="w-full rounded-xl border border-line p-2 font-medium hover:bg-tint"
      disabled={pending} onClick={onRestore}>{t('Restore original', '恢复原文')}</button>
  </section>;
}

function Progress({ phase, waiting, completed, failed, pending }: TaskProgress) {
  const { t } = usePreferences();
  const title = {
    running: waiting ? t('Waiting to retry', '正在等待重试') : t('Translating', '正在翻译'),
    paused: t('Paused', '已暂停'),
    finished: t('Finished', '翻译结束'),
    cancelled: t('Cancelled', '已取消'),
  };
  const processed = completed + failed;
  const total = processed + pending;
  return <div className="space-y-2 tabular-nums">
    <div className="flex items-center justify-between font-semibold">
      <h2>{title[phase]}</h2>
      <span className="text-xs text-muted">{processed} / {total}</span>
    </div>
    {total > 0 && <div role="progressbar" aria-label={t('Paragraphs processed', '已处理段落')}
      aria-valuenow={processed} aria-valuemin={0} aria-valuemax={total}
      className="h-1.5 overflow-hidden rounded-full bg-tint">
      <div className="h-full rounded-full bg-accent" style={{ width: `${100 * processed / total}%` }} />
    </div>}
    <div role="status" className="flex justify-between text-xs text-muted">
      <span>{t(`${completed} completed`, `已完成 ${completed}`)}</span>
      <span>{t(`${failed} failed`, `失败 ${failed}`)}</span>
      <span>{phase === 'cancelled'
        ? t(`${pending} cancelled`, `已取消 ${pending}`)
        : t(`${pending} pending`, `待处理 ${pending}`)}</span>
    </div>
  </div>;
}
