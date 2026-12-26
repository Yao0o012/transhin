import { useEffect, useRef, useState } from 'react';
import { duplicateName, type Prompt, type PromptCatalog, type PromptDraft, type PromptEdit, type PromptReply, type PromptRequest } from '../prompts/catalog';
import { usePreferences } from './preferences';

const field = 'block w-full mt-1 min-h-10 rounded-xl border border-line bg-surface px-3';
const action = 'min-h-10 rounded-lg px-3 font-medium text-accent hover:bg-tint';

function request(message: PromptRequest): Promise<PromptReply | null> {
  return chrome.runtime.sendMessage(message).catch(() => null);
}

export function Prompts() {
  const { t } = usePreferences();
  const [catalog, setCatalog] = useState<PromptCatalog | null>();
  const [draft, setDraft] = useState<PromptDraft & { previous?: PromptEdit }>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const add = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    void request({ type: 'prompt.read' }).then(setCatalog);
  }, []);
  useEffect(() => {
    if (!draft && !busy) add.current?.focus();
  }, [draft, busy]);
  if (catalog === null) return <p role="alert">{t('Reopen settings to load prompts.', '提示词加载失败，请重新打开设置。')}</p>;
  if (!catalog) return null;

  function edit(prompt?: Prompt) {
    setStatus('');
    setError('');
    setDraft({
      name: prompt?.name ?? '', body: prompt?.body ?? '',
      previous: prompt && { id: prompt.id, version: prompt.version },
    });
  }

  const { defaultId } = catalog;
  const impact = t(
    'Changing the text or deleting this prompt stops page and selection translations using this prompt. Completed page translations stay visible. Renaming does not stop translation.',
    '更改正文或删除提示词会停止使用它的整页和划词翻译，保留已显示的整页译文。仅改名不影响翻译。',
  );
  const outdated = t('This prompt changed. Review the latest version.', '提示词已变更，请核对最新版本。');

  async function update(prompt: Prompt, type: 'prompt.default' | 'prompt.delete') {
    const wasDefault = prompt.id === defaultId;
    if (type === 'prompt.delete') {
      const warning = wasDefault
        ? t('Delete the default prompt? Custom prompts will be disabled.', '删除默认提示词？删除后默认设置将回到未启用。')
        : t('Delete this prompt?', '删除这个提示词？');
      if (!confirm(warning + '\n' + prompt.name + '\n' + impact)) return;
    }
    const previous = { id: prompt.id, version: prompt.version };
    setBusy(true);
    setStatus('');
    const result = await request(type === 'prompt.delete'
      ? { type, previous, wasDefault } : { type, previous, defaultId });
    setBusy(false);
    if (!result) return setStatus(t('Unable to update. Try again.', '更新失败，请重试。'));
    setCatalog(result);
    setStatus(result.error ? outdated
      : type === 'prompt.delete' ? t('Prompt deleted', '已删除提示词')
      : t('Default updated', '已更新默认设置'));
  }

  return <div className="space-y-5">
    <p className="leading-relaxed text-muted">
      {t('Prompts stay in this Chrome profile. Page translations and shared-model phrase or passage translations send the enabled prompt text. Single words and independent selection models never receive it. Do not enter passwords or API keys.',
        '提示词保存在当前 Chrome 个人资料中。整页翻译及共用模型的短语、句段翻译会发送启用的提示词正文。查单词和使用独立划词模型时不发送。请勿填写密码或 API 密钥。')}
    </p>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="min-w-0 wrap-anywhere">{t('Default prompt', '默认提示词')} · <strong>
        {catalog.prompts.find(item => item.id === defaultId)?.name ?? t('Off', '未启用')}
      </strong></p>
      <button ref={add} className="primary" disabled={busy || !!draft} onClick={() => edit()}>{t('Add prompt', '新增提示词')}</button>
    </div>
    {draft && <form className="panel p-5" onSubmit={async event => {
      event.preventDefault();
      function invalid(field: string, message: string) {
        setError(message);
        const element = event.currentTarget.elements.namedItem(field);
        if (element instanceof HTMLElement) element.focus();
      }
      const duplicate = t('This prompt name already exists.', '提示词名称已存在。');
      if (!draft.name.trim()) return invalid('name', t('Enter a prompt name.', '请输入提示词名称。'));
      if (!draft.body.trim()) return invalid('body', t('Enter prompt text.', '请输入提示词正文。'));
      if (duplicateName(catalog.prompts, draft.name, draft.previous)) return invalid('name', duplicate);
      setError('');
      setBusy(true);
      const { previous, name, body } = draft;
      const result = await request({ type: 'prompt.save', draft: { name, body }, previous });
      setBusy(false);
      if (!result) return setError(t('Unable to save. Try again.', '保存失败，请重试。'));
      setCatalog(result);
      if (result.error === 'duplicate') return setError(duplicate);
      if (result.error === 'stale') return setError(outdated);
      setDraft(undefined);
      setStatus(t('Prompt saved', '已保存提示词'));
    }}>
      <fieldset disabled={busy} className="space-y-4">
        <label className="block">{t('Prompt name', '提示词名称')}
          <input name="name" className={field} autoFocus value={draft.name}
            onChange={event => setDraft({ ...draft, name: event.target.value })} />
        </label>
        <label className="block">{t('Prompt text', '提示词正文')}
          <textarea name="body" className={field + ' py-2'} rows={5} value={draft.body}
            onChange={event => setDraft({ ...draft, body: event.target.value })} />
        </label>
        {draft.previous && <p className="text-sm leading-relaxed text-muted">{impact}</p>}
        {error && <p role="alert">{error}</p>}
        <div className="flex gap-2">
          <button className="primary">{t('Save prompt', '保存提示词')}</button>
          <button type="button" className={action} onClick={() => setDraft(undefined)}>{t('Cancel', '取消')}</button>
        </div>
      </fieldset>
    </form>}
    <p role="status" className="empty:hidden">{status}</p>
    {catalog.prompts.length === 0 ? <p className="panel p-6 text-center text-muted">
      {t('No prompts yet', '还没有提示词')}
    </p> : <ul className="panel divide-y divide-line">
      {catalog.prompts.map(prompt => <li key={prompt.id} className="space-y-2 p-5 wrap-anywhere">
        <p className="font-semibold"><span>{prompt.name}</span>
          {defaultId === prompt.id && <span className="ml-2 rounded-lg bg-tint px-2 py-1 text-xs text-accent">
            {t('Default', '默认')}
          </span>}
        </p>
        <p className="whitespace-pre-wrap">{prompt.body}</p>
        <div className="flex flex-wrap justify-end gap-1">
          <button className={action} disabled={busy || !!draft} onClick={() => update(prompt, 'prompt.default')}>
            {defaultId === prompt.id ? t('Clear default', '取消默认') : t('Set as default', '设为默认')}
          </button>
          <button className={action} disabled={busy || !!draft} onClick={() => edit(prompt)}
            aria-label={t('Edit ', '编辑 ') + prompt.name}>{t('Edit', '编辑')}</button>
          <button className={action} disabled={busy || !!draft} onClick={() => update(prompt, 'prompt.delete')}
            aria-label={t('Delete ', '删除 ') + prompt.name}>{t('Delete', '删除')}</button>
        </div>
      </li>)}
    </ul>}
  </div>;
}
