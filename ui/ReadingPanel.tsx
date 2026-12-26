import { UsageSummary } from './UsageSummary';
import { useGlossarySummary, usePromptChoices } from './useRuleSummaries';
import { connectReader, send } from '../translation/reader';
import { useEffect, useState, type ReactNode } from 'react';
import { accessFor, modelRef, requestAccess, type Catalog } from '../models/profile';
import { pageRules, samePageSelection, type DocumentAddress, type PageChoice, type PageCommand, type PageStatus } from '../translation/protocol';
import { TargetLanguage, targetLabel } from './TargetLanguage';
import { styleLabel } from './TranslationStyle';
import { isStyle, styles } from '../translation/styles';
import { TaskControls } from './TaskControls';
import { SelectionSummary } from './SelectionSummary';
import { usePreferences } from './preferences';

export function ReadingPanel({ catalog, children }: { catalog: Catalog; children: ReactNode }) {
  const { t, target: defaultTarget, defaultStyle, language, initialLoad } = usePreferences();
  const [pending, setPending] = useState(false);
  const [requestedHost, setRequestedHost] = useState<string>();
  const [needsAccess, setNeedsAccess] = useState(false);
  const [editingTarget, setEditingTarget] = useState(false);
  const [error, setError] = useState<PageStatus['refused'] | 'article'>();
  const [page, setPage] = useState<DocumentAddress>();
  const [status, setStatus] = useState<PageStatus>();
  const { profiles, defaultId } = catalog;
  const pageModelId = status?.choice.profileId ?? defaultId;
  const profile = profiles.find(item => item.id === pageModelId);
  const target = status?.choice.target ?? defaultTarget;
  const prompts = usePromptChoices();
  const glossary = useGlossarySummary(target);
  const promptId = status?.choice.promptId;
  const rules = prompts && pageRules(status?.choice ?? {}, defaultStyle.id, prompts);
  const selection = profile && rules && glossary && { model: modelRef(profile), target, glossaryRevision: glossary.revision, ...rules };
  const changed = status?.active && selection && !samePageSelection(status.active, selection);

  useEffect(() => {
    chrome.tabs.query({ active: true, currentWindow: true }).then(async ([current]) => {
      const { address, status } = await connectReader(current);
      setStatus(status);
      setPage(address);
    }).catch(() => setError('page'));
  }, []);

  useEffect(() => {
    let current = true;
    setNeedsAccess(false);
    function checkAccess() {
      if (profile) chrome.permissions.contains(accessFor(profile.baseUrl)).then(allowed => {
        if (current) setNeedsAccess(!allowed);
      });
    }
    checkAccess();
    chrome.permissions.onRemoved.addListener(checkAccess);
    chrome.permissions.onAdded.addListener(checkAccess);
    return () => {
      current = false;
      chrome.permissions.onRemoved.removeListener(checkAccess);
      chrome.permissions.onAdded.removeListener(checkAccess);
    };
  }, [profile]);

  async function update(command: Exclude<PageCommand, { type: 'status' }>) {
    if (!page) return;
    const result = await send(page, command);
    if (!result || result.refused === 'page') {
      setPage(undefined);
      setStatus(undefined);
      setError('page');
    } else if (command.articleId !== result.articleId) {
      setError('article');
      setStatus(result);
    } else if (command.type !== 'choose') {
      setStatus(result);
      if (result.refused) setError(result.refused);
      else if (command.type !== 'restore' && !result.active) setError('page');
    }
  }

  function choose(change: PageChoice) {
    if (!page || !status) return;
    const choice = { ...status.choice, ...change };
    setStatus({ ...status, choice });
    setError(undefined);
    update({ type: 'choose', articleId: status.articleId, choice }).catch(() => setError('page'));
  }

  async function start(grantOnly = false) {
    if (!page || !status || !selection || editingTarget || pending || (!grantOnly && status.active && !changed)) return;
    setPending(true);
    setError(undefined);
    try {
      setRequestedHost(new URL(selection.model.baseUrl).host);
      if (!await requestAccess(selection.model.baseUrl)) {
        setError('permission');
        return;
      }
      if (grantOnly) return;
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
  const pageAdvice = t('Cannot access this page. Open a regular webpage and allow Transhin to read it.',
    '无法访问此页面。请打开普通网页并允许 Transhin 读取当前页面。');
  if (!profiles.length && !status?.active) return <>
    {error === 'page' && <p role="alert" className="px-5 py-3 text-xs">{pageAdvice}</p>}
    {children}
    <div className="px-5"><UsageSummary panel address={page} key={status?.articleId} /></div>
  </>;

  const host = profile && new URL(profile.baseUrl).host;
  const active = status?.active;
  const activePrompt = active?.prompt
    ? prompts?.choices.find(item => item.id === active.prompt?.id)?.name ?? t('Prompt unavailable', '提示词不可用')
    : t('Off', '未启用');
  return <main className="px-5 py-4">
    {profiles.length ? <fieldset disabled={!page || pending} className="mb-4 min-w-0">
      {active && <legend className="mb-2 font-semibold text-accent">{t('Next translation', '待用选择')}</legend>}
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
      <div className="mt-3 grid grid-cols-1 gap-1.5 text-[13px]">
        <label className="font-medium" htmlFor="page-style">{t('Translation style', '翻译风格')}</label>
        <select id="page-style" className="min-h-9 min-w-0 rounded-xl border border-line bg-surface px-2"
          value={status?.choice.style ?? ''} onChange={event => {
            const style = event.target.value;
            choose({ style: isStyle(style) ? style : undefined });
          }}>
          <option value="">{t('Follow default', '跟随全局')} · {styleLabel(defaultStyle.id, t)}</option>
          {styles.map(id => <option key={id} value={id}>{styleLabel(id, t)}</option>)}
        </select>
        {prompts && <>
          <label className="mt-1 font-medium" htmlFor="page-prompt">{t('Custom prompt', '自定义提示词')}</label>
          <select id="page-prompt" className="min-h-9 min-w-0 rounded-xl border border-line bg-surface px-2"
            value={promptId === null ? 'off' : promptId ?? ''}
            onChange={event => choose({ promptId: event.target.value === 'off' ? null : event.target.value || undefined })}>
            <option value="">{t('Follow default', '跟随全局')} · {prompts.prompt?.name ?? t('Off', '未启用')}</option>
            <option value="off">{t('Off', '不使用')}</option>
            {!rules && <option disabled value={promptId ?? ''}>{t('Deleted prompt', '提示词已删除')}</option>}
            {prompts.choices.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
        </>}
      </div>
      {prompts && !rules && <p role="alert" className="mt-2 text-xs">
        {t('The prompt for this page was deleted. Choose another prompt, turn it off or follow the default.',
          '此页选择的提示词已删除，请重选、不使用或跟随全局。')}
      </p>}
      {(prompts === null || glossary === null) && <p role="alert" className="mt-2 text-xs">
        {t('Reopen the panel to check your translation rules.', '请重新打开面板核对翻译规则。')}
      </p>}
      <p className="mt-1 text-xs leading-relaxed text-muted">
        {t('Page translation sends enabled prompt text to this model. Never include passwords or API keys.',
          '整页翻译会将启用的提示词正文发给此模型。请勿填写密码或 API 密钥。')}
      </p>
    </fieldset> : <p className="mb-3 text-muted">
      {t('The model is no longer available.', '此模型已不可用。')}
      {!profiles.length && <button className="ml-1 text-accent hover:underline" onClick={() => chrome.runtime.openOptionsPage()}>
        {t('Settings', '设置')}
      </button>}
    </p>}
    {initialLoad && page && profile && !active && <p role="status" className="mb-3 text-sm text-muted">
      {t('Your saved preferences are loaded. Check them, then use the shortcut again to translate.',
        '已载入原有偏好。请核对设置后再次按快捷键翻译。')}
    </p>}
    {page && profile && <p className="mb-3 text-xs leading-relaxed text-muted">
      {t('Page translation sends this page’s content, including new and edited text, to your model. Translation and retries may incur charges.',
        '整页翻译会把当前页正文及后续新增、改写的文字发给所选模型。翻译和重试都可能产生费用。')}
    </p>}
    {error && <p role="alert" className="mb-2 text-xs leading-4 wrap-anywhere">{error === 'page'
      ? pageAdvice
      : error === 'changed' ? t('Your translation settings changed. Review them and try again.',
        '翻译设置已更改，请核对后重新发起。')
      : error === 'article' ? t('The article changed. Check your choices and try again.', '文章已切换，请确认选择后重试。')
      : requestedHost !== host ? t(`Access to ${requestedHost} was denied. Review the selected service before translating.`,
        `未获授权访问 ${requestedHost}。请核对当前选择的服务后再翻译。`)
      : t(`Allow access to ${host} to translate.`, `请允许访问 ${host} 后再翻译此页。`)
    }</p>}
    {profile && (!active || changed) && <button disabled={!selection || !status || pending || editingTarget}
      className={changed
        ? 'min-h-10 w-full rounded-xl bg-tint font-semibold text-accent enabled:hover:underline disabled:opacity-50'
        : 'primary w-full'} onClick={() => start()}>
      {changed ? t('Retranslate', '重新翻译') : t('Translate this page', '翻译此页')}
    </button>}
    {page && profile && needsAccess && <div className="mt-3 text-xs leading-5 text-muted">
      <button className="font-medium text-accent hover:underline" disabled={!selection || pending || editingTarget}
        onClick={() => start(true)}>{t(`Allow access to ${host}`, `允许访问 ${host}`)}</button>
      <p>{active
        ? t('Granting access will not restart a stopped task. Restore the original and start again.',
          '单独授权不会重启已停止的任务。请恢复原文后重新发起翻译。')
        : t('After granting access, press the shortcut again to translate.', '授权后再次按快捷键即可翻译。')}</p>
    </div>}
    {active && <p className="mt-3 mb-3 rounded-xl bg-tint px-3 py-2 text-xs leading-relaxed wrap-anywhere"
      title={`${active.model.baseUrl} · ${active.model.modelId} → ${targetLabel(active.target, t)}`}>
      <strong>{t('Current task', '当前任务')}</strong> · {new URL(active.model.baseUrl).host} · {active.model.modelId}
      {' → '}{targetLabel(active.target, t)} · {styleLabel(active.style, t)} · {t('Prompt', '提示词')} · {activePrompt}
    </p>}
    {active && page && <TaskControls page={page} articleId={status.articleId} pending={pending} onRestore={restore}
      onArticleChange={() => send(page, { type: 'status' }).then(result => {
        setStatus(result);
        if (!result) setError('page');
      }).catch(() => setError('page'))} />}
    <SelectionSummary count={glossary?.count} catalog={catalog} page={status?.choice ?? {}} prompts={prompts} />
    <UsageSummary panel address={page} key={status?.articleId} />
  </main>;
}
