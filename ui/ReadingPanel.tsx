import { useEffect, useState, type ReactNode } from 'react';
import { modelRef, requestAccess, type Catalog } from '../models/profile';
import { sameSelection, type DocumentAddress, type PageChoice, type PageCommand, type PageStatus } from '../translation/protocol';
import { TargetLanguage, targetLabel } from './TargetLanguage';
import { TaskControls } from './TaskControls';
import { SelectionSummary } from './SelectionSummary';
import { usePreferences } from './preferences';

function send({ tabId, documentId }: DocumentAddress, command: PageCommand): Promise<PageStatus> {
  return chrome.tabs.sendMessage(tabId, command, { documentId });
}

export function ReadingPanel({ catalog, children }: { catalog: Catalog; children: ReactNode }) {
  const { t, target: defaultTarget, language } = usePreferences();
  const [pending, setPending] = useState(false);
  const [editingTarget, setEditingTarget] = useState(false);
  const [error, setError] = useState<'page' | 'permission' | 'article'>();
  const [page, setPage] = useState<DocumentAddress>();
  const [status, setStatus] = useState<PageStatus>();
  const { profiles, defaultId } = catalog;
  const pageModelId = status?.choice.profileId ?? defaultId;
  const profile = profiles.find(item => item.id === pageModelId);
  const target = status?.choice.target ?? defaultTarget;
  const selection = profile && { model: modelRef(profile), target };
  const changed = status?.active && selection && !sameSelection(status.active, selection);

  useEffect(() => {
    chrome.tabs.query({ active: true, currentWindow: true }).then(async ([current]) => {
      const url = current?.url;
      if (current?.id == null || !url || !/^https?:\/\//.test(url)
        || new URL(url).hostname === 'chromewebstore.google.com') {
        setError('page');
        return;
      }
      // Only install the listener. Reading begins on an explicit start command.
      const tabId = current.id;
      const [frame] = await chrome.scripting.executeScript({ target: { tabId }, files: ['reader.js'] });
      if (!frame?.documentId) throw new Error();
      const address = { tabId, documentId: frame.documentId };
      setStatus(await send(address, { type: 'status' }));
      setPage(address);
    }).catch(() => setError('page'));
  }, []);

  async function update(command: Exclude<PageCommand, { type: 'status' }>) {
    if (!page) return;
    const result = await send(page, command);
    if (command.articleId !== result.articleId) {
      setError('article');
      setStatus(result);
    } else if (command.type !== 'choose') {
      setStatus(result);
      if (command.type !== 'restore' && !result.active) setError('page');
    }
  }

  function choose(change: PageChoice) {
    if (!page || !status) return;
    const choice = { ...status.choice, ...change };
    setStatus({ ...status, choice });
    setError(undefined);
    update({ type: 'choose', articleId: status.articleId, choice }).catch(() => setError('page'));
  }

  async function start() {
    if (!page || !status || !selection || editingTarget || pending || (status.active && !changed)) return;
    setPending(true);
    setError(undefined);
    try {
      if (!await requestAccess(selection.model.baseUrl)) {
        setError('permission');
        return;
      }
      await update({ type: changed ? 'retranslate' : 'start', articleId: status.articleId, selection, language });
    } catch {
      setError('page');
    } finally {
      setPending(false);
    }
  }

  async function restore() {
    if (!page || !status) return;
    setPending(true);
    setError(undefined);
    try {
      await update({ type: 'restore', articleId: status.articleId });
    } catch {
      setError('page');
    } finally {
      setPending(false);
    }
  }

  if (!status && !error) return null;
  if (!profiles.length && !status?.active) return children;

  const host = profile && new URL(profile.baseUrl).host;
  const active = status?.active;
  return <main className="px-5 py-4">
    {profiles.length ? <fieldset disabled={!page || pending} className="mb-4 min-w-0">
      <div className="mb-2 flex items-center justify-between">
        <label htmlFor="model" className="font-semibold">{t('Model', '模型')}</label>
        <span className="text-xs text-muted">{t('This page only', '仅当前页面')}</span>
      </div>
      <select id="model" className="min-h-10 w-full rounded-xl border border-line bg-surface px-3 font-medium"
        value={profile?.id ?? ''} onChange={event => choose({ profileId: event.target.value })}>
        {!profile && <option disabled value="">{t('Choose a page model', '请选择整页模型')}</option>}
        {profiles.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
      {profile
        ? <p title={profile.baseUrl} className="mt-1.5 truncate text-xs text-muted">{profile.baseUrl}</p>
        : <p className="mt-1.5 text-xs text-muted">{pageModelId
          ? t('Page model unavailable. Choose another model.', '整页模型不可用，请重新选择。')
          : t('Choose a default model in Settings, or pick one here for this page.', '请在设置中选择默认模型，或在此临时选择当前页面的整页模型。')
        }</p>}
      <div className="mt-4 grid grid-cols-[auto_16px_minmax(0,1fr)] items-start gap-2.5">
        <span className="pt-2.5 text-[13px] font-medium">{t('Auto-detect', '自动识别')}</span>
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" className="mt-3 text-accent"
          stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 12h15m-6-6 6 6-6 6" />
        </svg>
        <TargetLanguage label={t('Target language', '目标语言')} value={target}
          onChange={target => choose({ target })} onDraftChange={setEditingTarget} />
      </div>
    </fieldset> : <p className="mb-3 text-muted">
      {t('The model is no longer available.', '此模型已不可用。')}
      {!profiles.length && <button className="ml-1 text-accent hover:underline" onClick={() => chrome.runtime.openOptionsPage()}>
        {t('Settings', '设置')}
      </button>}
    </p>}
    {page && profile && <p className="mb-3 text-xs leading-relaxed text-muted">
      {t('Page translation sends this page’s content, including new and edited text, to your model and may incur charges.',
        '整页翻译会把当前页正文及后续新增、改写的文字发给所选模型，可能产生费用。')}
    </p>}
    {error && <p role="alert" className="mb-2 text-xs leading-4 wrap-anywhere">{error === 'page'
      ? t('Cannot access this page. Open a regular webpage and allow Transhin to read it.',
        '无法访问此页面。请打开普通网页并允许 Transhin 读取当前页面。')
      : error === 'article' ? t('The article changed. Check your choices and try again.', '文章已切换，请确认选择后重试。')
      : t(`Allow access to ${host} to translate.`, `请允许访问 ${host} 后再翻译此页。`)
    }</p>}
    {profile && (!active || changed) && <button disabled={!status || pending || editingTarget}
      className={changed
        ? 'min-h-10 w-full rounded-xl bg-tint font-semibold text-accent enabled:hover:underline disabled:opacity-50'
        : 'primary w-full'} onClick={start}>
      {changed ? t('Retranslate', '重新翻译') : t('Translate this page', '翻译此页')}
    </button>}
    {active && changed && <p className="mt-3 mb-2 truncate text-xs text-muted"
      title={`${active.model.baseUrl} · ${active.model.modelId} → ${targetLabel(active.target, t)}`}>
      {t('Current task', '当前任务')} · {new URL(active.model.baseUrl).host} → {targetLabel(active.target, t)}
    </p>}
    {active && page && <TaskControls page={page} articleId={status.articleId} pending={pending} onRestore={restore}
      onArticleChange={() => send(page, { type: 'status' }).then(setStatus).catch(() => setError('page'))} />}
    <SelectionSummary catalog={catalog} page={status?.choice ?? {}} />
  </main>;
}
