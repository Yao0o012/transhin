import { useEffect, useRef, useState } from 'react';
import { duplicateTerm, normalizeTerm, type GlossaryEntry, type GlossaryReply, type GlossaryRequest, type Term, type TermRef } from '../glossary/entry';
import { targets } from '../translation/targets';
import { targetLabel } from './TargetLanguage';
import { usePreferences } from './preferences';

const field = 'block w-full mt-1 min-h-10 rounded-xl border border-line bg-surface px-3';
const action = 'min-h-10 rounded-lg px-3 font-medium text-accent hover:bg-tint';
type Draft = {
  previous?: TermRef;
  source: string;
  keep: boolean;
  target: string;
  custom: boolean;
  translation: string;
};

function focusAlert(element: HTMLElement | null) {
  element?.focus();
}

function request(message: GlossaryRequest): Promise<GlossaryReply | null> {
  return chrome.runtime.sendMessage(message).catch(() => null);
}

export function Glossary() {
  const { t, target } = usePreferences();
  const [entries, setEntries] = useState<GlossaryEntry[] | null>();
  const [draft, setDraft] = useState<Draft>();
  const [error, setError] = useState<{ field?: string; message?: string }>();
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!error?.field) return;
    const input = form.current?.elements.namedItem(error.field);
    if (input instanceof HTMLElement) input.focus();
  }, [error]);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState(false);
  const add = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!draft && !busy) add.current?.focus();
  }, [draft, busy]);
  useEffect(() => {
    // Storage events are ordered. A late read or save reply could otherwise undo a newer event.
    function changed(changes: Record<string, chrome.storage.StorageChange>) {
      if (changes.glossary) setEntries((changes.glossary.newValue ?? []) as GlossaryEntry[]);
    }
    chrome.storage.local.onChanged.addListener(changed);
    void request({ type: 'glossary.read' }).then(result => setEntries(current => current ?? result?.entries ?? null));
    return () => chrome.storage.local.onChanged.removeListener(changed);
  }, []);
  if (entries === null) return <p role="alert">{t('Reopen settings to load the glossary.', '词条加载失败，请重新打开设置。')}</p>;
  if (!entries) return null;

  function edit(entry?: GlossaryEntry) {
    const language = entry?.target ?? target;
    setStatus('');
    setError(undefined);
    setStale(false);
    setDraft({
      previous: entry && { id: entry.id, revision: entry.revision },
      source: entry?.source ?? '', keep: entry?.target === null, target: language,
      custom: !targets.some(item => item.name === language), translation: entry?.translation ?? '',
    });
  }

  function scope(entry: GlossaryEntry) {
    return entry.target === null ? t('All languages', '所有目标语言') : targetLabel(entry.target, t);
  }

  const impact = t(
    'Glossary changes stop page and selection translations in the affected languages. Entries kept in the original affect all languages. Completed page translations stay visible.',
    '增删或修改词条会停止相关目标语言的整页和划词翻译，保留已显示的整页译文。“始终保留原文”影响所有目标语言。',
  );

  async function remove(entry: GlossaryEntry) {
    const label = entry.source + ' · ' + scope(entry);
    if (!confirm(t('Delete this term?', '删除这个词条？') + '\n' + label + '\n' + impact)) return;
    setBusy(true);
    const result = await request({ type: 'glossary.delete', previous: { id: entry.id, revision: entry.revision } });
    setBusy(false);
    setStatus(!result ? t('Unable to delete. Try again.', '删除失败，请重试。')
      : result.error ? t('This term changed. Review it before deleting.', '词条已变更，请核对后再删除。')
      : t('Term deleted', '已删除词条'));
  }

  const search = normalizeTerm(query).toLowerCase();
  const matches = entries.filter(entry => [entry.source, entry.translation ?? '']
    .some(text => normalizeTerm(text).toLowerCase().includes(search)));
  const term: Term | undefined = draft && (draft.keep
    ? { source: draft.source, target: null, translation: null }
    : { source: draft.source, target: draft.target, translation: draft.translation });
  const conflict = term && duplicateTerm(entries, term, draft?.previous);
  const invalidField = error?.message ? error.field : !stale && conflict ? 'source' : undefined;
  return <div className="space-y-5">
    <p className="text-muted">{t('Your glossary stays in this Chrome profile. Page scripts may read terms that Transhin inserts locally into translations and selection popups. Requests already sent may still incur charges after you stop translating.',
      '术语表保存在当前 Chrome 个人资料中。网页脚本可能读到整页译文和划词浮窗里由本机填回的指定译法。停止翻译后，已发出的请求仍可能产生费用。')}</p>
    <p className="text-muted">{t(
      'Matching is case-sensitive. Latin letters, digits and underscores form a word, so “port” skips “portal”. At each position, the longest match wins, such as “port number” over “port”.',
      '匹配区分大小写。拉丁字母、数字和下划线组成的词不能拆开，例如 port 不匹配 portal。从左到右匹配，同一起点取最长词条，例如 port number 优先于 port。',
    )}</p>
    <div className="flex flex-wrap items-end gap-3">
      <label className="min-w-0 flex-1">{t('Search terms and translations', '搜索原词或指定译法')}
        <input type="search" className={field} value={query} onChange={event => setQuery(event.target.value)} />
      </label>
      <button ref={add} className="primary" disabled={!!draft || busy} onClick={() => edit()}>{t('Add term', '新增词条')}</button>
    </div>
    {draft && term && <form ref={form} onInput={() => setError(undefined)} key={draft.previous?.id ?? 'new'} className="panel p-5" onSubmit={async event => {
      event.preventDefault();
      if (!draft.source.trim()) return setError({ field: 'source', message: t('Enter a source term.', '请输入原词。') });
      if (!draft.keep && !draft.target.trim()) return setError({ field: 'target', message: t('Enter a target language.', '请输入目标语言。') });
      if (!draft.keep && !draft.translation.trim()) return setError({ field: 'translation', message: t('Enter a preferred translation.', '请输入指定译法。') });
      setError(undefined);
      setBusy(true);
      const result = await request({ type: 'glossary.save', term, previous: draft.previous });
      setBusy(false);
      if (!result) return setError({ message: t(
        'Unable to save locally. Check available storage and try again.',
        '本地保存失败，请检查可用存储空间后重试。',
      ) });
      if (result.error === 'stale') return setStale(true);
      if (result.error === 'duplicate') return setError({ field: 'source' });
      setDraft(undefined);
      setQuery('');
      setStatus(t('Term saved', '已保存词条'));
    }}>
      <fieldset disabled={busy} className="space-y-4">
        <label className="block">{t('Source term', '原词')}
          <input name="source" className={field} autoFocus value={draft.source}
            aria-invalid={invalidField === 'source'} aria-describedby={invalidField === 'source' ? 'term-error' : undefined}
            onChange={event => setDraft({ ...draft, source: event.target.value })} />
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" className="size-4 accent-accent" checked={draft.keep}
            onChange={event => setDraft({ ...draft, keep: event.target.checked })} />
          {t('Always keep original', '始终保留原文')}
        </label>
        {!draft.keep && <>
          <label className="block">{t('Target language', '目标语言')}
            <select className={field} value={draft.custom ? '' : draft.target} onChange={event =>
              setDraft({ ...draft, custom: !event.target.value, target: event.target.value })}>
              {targets.map(({ name, zh }) => <option key={name} value={name}>{t(name, zh)}</option>)}
              <option value="">{t('Custom…', '自定义…')}</option>
            </select>
          </label>
          {draft.custom && <label className="block">{t('Custom language', '自定义语言')}
            <input name="target" className={field} value={draft.target}
              aria-invalid={invalidField === 'target'} aria-describedby={invalidField === 'target' ? 'term-error' : undefined} maxLength={80}
              onChange={event => setDraft({ ...draft, target: event.target.value })} />
          </label>}
          <label className="block">{t('Preferred translation', '指定译法')}
            <input name="translation" className={field} value={draft.translation}
              aria-invalid={invalidField === 'translation'} aria-describedby={invalidField === 'translation' ? 'term-error' : undefined}
              onChange={event => setDraft({ ...draft, translation: event.target.value })} />
          </label>
        </>}
        <p className="text-sm leading-relaxed text-muted">{impact}</p>
        {stale ? <div role="alert" tabIndex={-1} ref={focusAlert}>
          {entries.some(item => item.id === draft.previous?.id)
            ? t('This term changed. Review the latest version.', '词条已变更，请核对最新版本。')
            : t('This term was deleted.', '该词条已删除。')}
          <button type="button" className={action} onClick={() => {
            setStale(false);
            setDraft({ ...draft, previous: undefined });
          }}>{t('Use draft for a new term', '用草稿新建词条')}</button>
        </div> : error?.message ? <p role="alert" id="term-error" tabIndex={-1} ref={error.field ? undefined : focusAlert}>{error.message}</p>
        : conflict && <div className="rounded-xl bg-canvas p-3 wrap-anywhere" role="alert" id="term-error">
          {t('This term already exists', '已有相冲突的词条')} · {conflict.source} · {scope(conflict)}
          <button type="button" className={action} onClick={() => edit(conflict)}>
            {t('Edit existing term', '编辑已有词条')}
          </button>
        </div>}
        <div className="flex gap-2">
          <button className="primary" disabled={stale}>{t('Save term', '保存词条')}</button>
          <button className={action} type="button" onClick={() => setDraft(undefined)}>{t('Cancel', '取消')}</button>
        </div>
      </fieldset>
    </form>}
    <p role="status" className="empty:hidden">{status}</p>
    {matches.length === 0 ? <p className="panel p-6 text-center text-muted">
      {entries.length ? t('No matching terms', '没有匹配的搜索结果') : t('No terms yet', '还没有词条')}
    </p> : <ul className="panel divide-y divide-line">
      {matches.map(entry => <li key={entry.id} className="flex flex-wrap items-center justify-between gap-3 p-5">
        <div className="min-w-0 wrap-anywhere">
          <p className="font-semibold">{entry.source}</p>
          <p className="mt-1 text-muted">{scope(entry)}</p>
          <p className="whitespace-pre-wrap">{entry.translation ?? t('Always keep original', '始终保留原文')}</p>
        </div>
        <div className="flex">
          <button className={action} disabled={!!draft || busy} onClick={() => edit(entry)}
            aria-label={[t('Edit', '编辑'), entry.source, scope(entry)].join(' ')}>{t('Edit', '编辑')}</button>
          <button className={action} disabled={!!draft || busy} onClick={() => remove(entry)}
            aria-label={[t('Delete', '删除'), entry.source, scope(entry)].join(' ')}>{t('Delete', '删除')}</button>
        </div>
      </li>)}
    </ul>}
  </div>;
}
