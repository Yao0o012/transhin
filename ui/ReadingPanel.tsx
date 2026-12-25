import { useEffect, useState } from 'react';
import { requestAccess, type Profile } from '../models/profile';
import type { PageCommand, PageStatus } from '../translation/protocol';
import { targetLabel } from './TargetLanguage';
import { usePreferences } from './preferences';

function send(tabId: number, command: PageCommand, documentId?: string): Promise<PageStatus> {
  return chrome.tabs.sendMessage(tabId, command, documentId ? { documentId } : { frameId: 0 });
}

export function ReadingPanel({ profile }: { profile: Profile }) {
  const { t, target, language } = usePreferences();
  const host = new URL(profile.baseUrl).host;
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<'page' | 'permission'>();
  const [tabId, setTabId] = useState<number>();
  const [status, setStatus] = useState<PageStatus>();

  useEffect(() => {
    chrome.tabs.query({ active: true, currentWindow: true }).then(async ([current]) => {
      const url = current?.url;
      if (current?.id == null || !url || !/^https?:\/\//.test(url)
        || new URL(url).hostname === 'chromewebstore.google.com') {
        setError('page');
        return;
      }
      setTabId(current.id);
      // A document without an injected reader has no active translation.
      setStatus(await send(current.id, { type: 'status' }).catch(() => ({ active: false })));
    }).catch(() => setError('page'));
  }, []);

  async function start() {
    if (tabId == null || pending || status?.active) return;
    setPending(true);
    setError(undefined);
    try {
      const [allowed, frames] = await Promise.all([
        requestAccess(profile.baseUrl),
        chrome.scripting.executeScript({ target: { tabId }, files: ['reader.js'] }),
      ]);
      if (!allowed) {
        setError('permission');
        return;
      }
      const documentId = frames[0]?.documentId;
      if (!documentId) throw new Error();
      const { id, baseUrl, modelId } = profile;
      const selection = { model: { id, baseUrl, modelId }, target };
      const result = await send(tabId, { type: 'start', selection, language }, documentId);
      if (!result.active && !result.empty) setError('page');
      setStatus(result);
    } catch {
      setError('page');
    } finally {
      setPending(false);
    }
  }

  async function restore() {
    if (tabId == null) return;
    setPending(true);
    try {
      setStatus(await send(tabId, { type: 'restore' }));
    } catch {
      setError('page');
    } finally {
      setPending(false);
    }
  }

  return <main className="p-5">
    <div className="flex items-center justify-between gap-2">
      <h1 className="text-xs font-medium text-muted">{t('Default model', '默认模型')}</h1>
      <button className="text-xs font-semibold text-accent hover:underline" onClick={() => chrome.runtime.openOptionsPage()}>
        {t('Settings', '设置')}
      </button>
    </div>
    <p className="mt-1 text-lg font-semibold wrap-anywhere">{profile.name}</p>
    <p className="text-xs text-muted wrap-anywhere">{profile.baseUrl}</p>
    <div className="my-4 flex items-center justify-between gap-2 rounded-xl bg-tint px-3 py-3 text-[13px] font-medium">
      <span className="shrink-0">{t('Auto-detect', '自动识别')}</span>
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" className="text-accent"
        stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 12h15m-6-6 6 6-6 6" />
      </svg>
      <span className="text-right wrap-anywhere">{targetLabel(target, t)}</span>
    </div>
    {status?.empty && !pending && !error && <p role="status" className="mb-3 text-sm text-muted">
      {t('No text needs translation.', '没有需要翻译的内容。')}
    </p>}
    {error && <p role="alert" className="mb-3 text-sm">{error === 'page'
      ? t('Cannot access this page. Open a regular webpage and allow Transhin to read it.',
        '无法访问此页面。请打开普通网页并允许 Transhin 读取当前页面。')
      : t(`Allow access to ${host} to translate this page.`, `请允许访问 ${host} 后再翻译此页。`)
    }</p>}
    <button disabled={!status || pending || status.active} className="primary w-full" onClick={start}>
      {t('Translate this page', '翻译此页')}
    </button>
    {status?.active && <button className="mt-3 w-full rounded-xl border border-line p-2 font-medium hover:bg-tint"
      disabled={pending} onClick={restore}>{t('Restore original', '恢复原文')}</button>}
  </main>;
}
