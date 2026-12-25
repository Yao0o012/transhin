import { useState, type FormEvent } from 'react';
import { isLoopback, normalizeBaseUrl, requestCatalog, testTranslation, type Catalog, type Draft, type ProbeResult, type Profile } from '../models/profile';
import { useModels } from './useModels';
import { usePreferences } from './preferences';

const field = 'mt-2 w-full rounded-xl border border-line bg-canvas px-3.5 py-2.5 font-normal text-ink placeholder:text-muted/70';

function Sample({ profile, dirty }: { profile: Profile; dirty: boolean }) {
  const { t } = usePreferences();
  const [result, setResult] = useState<ProbeResult>();
  const [testing, setTesting] = useState(false);

  async function run() {
    setTesting(true);
    setResult(undefined);
    setResult(await testTranslation(profile));
    setTesting(false);
  }

  const endpoint = new URL(profile.baseUrl);
  const host = endpoint.host;
  const errors = {
    permission: t(`Allow access to ${host} to test this model.`, `请允许访问 ${host} 后再试译。`),
    auth: profile.hasKey
      ? t('Check your API key and model permissions.', '请检查 API 密钥和模型访问权限。')
      : t('Access denied. Enter an API key and save the model before trying again.', '访问被拒绝。请补充 API 密钥并保存模型后重试。'),
    network: isLoopback(endpoint)
      ? t(`Could not connect. Check that your local server is running at ${host}.`, `连接失败。请确认本机服务已在 ${host} 启动。`)
      : t('Could not connect. Check the address and your network.', '连接失败。请检查地址和网络。'),
    invalid: t('No complete translation. Check the address and model ID.', '未收到完整译文，请检查地址和模型 ID。'),
  };

  return (
    <section className="panel mt-5 space-y-3 p-6 sm:p-7">
      <h2 className="text-base font-semibold wrap-anywhere">{t('Sample translation', '试译示例')} · {profile.name}</h2>
      <p className="leading-relaxed text-muted">
        {t('Send “Good morning.” to the saved service below. Your provider may charge for this request.',
          '将示例 “Good morning.” 发往以下已保存的服务。本次试译可能产生费用。')}
      </p>
      <p className="font-mono text-xs text-accent wrap-anywhere">{profile.baseUrl}</p>
      <button className="rounded-xl border border-line px-4 py-2.5 font-semibold text-accent hover:bg-tint disabled:opacity-60"
        type="button" onClick={run} disabled={testing || dirty}>
        {testing ? t('Translating…', '正在试译…') : t('Test translation', '测试翻译')}
      </button>
      {dirty && <p className="text-muted">{t('Save changes before testing.', '请先保存修改再试译。')}</p>}
      {!dirty && result && ('text' in result
        ? <p role="status" className="rounded-xl bg-tint p-4 wrap-anywhere">{result.text}</p>
        : <p role="alert" className="font-medium">{errors[result.error]}</p>)}
    </section>
  );
}

export function Models() {
  const { t } = usePreferences();
  const { catalog, setCatalog, error } = useModels();
  const [selected, setSelected] = useState<string | null>();
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  if (error) return <p role="alert">{t('Unable to load models. Reopen settings.', '模型加载失败，请重新打开设置。')}</p>;
  if (!catalog) return null;
  const activeId = selected === undefined ? catalog.defaultId : selected;
  const profile = catalog.profiles.find(item => item.id === activeId);

  function edit(id: string | null) {
    if (id === activeId) return;
    setSelected(id);
    setRevision(0);
  }

  async function update(type: 'model.default' | 'model.delete', item: Profile) {
    if (type === 'model.delete' && !window.confirm(t(
      `Delete “${item.name}” and its saved credentials?`,
      `删除「${item.name}」及其保存的凭据？`,
    ))) return;
    const next = await requestCatalog({ type, id: item.id });
    setFailed(!next);
    if (next) {
      if (type === 'model.delete' && item.id === activeId) {
        setSelected(undefined);
        setRevision(0);
      } else {
        setSelected(activeId);
      }
      setCatalog(next);
    }
  }

  function saved(value: Catalog) {
    setCatalog(value);
    setSelected(profile?.id ?? value.profiles.at(-1)?.id);
    setRevision(revision + 1);
  }

  return (
    <>
      {catalog.profiles.length > 0 && <section className="panel mb-5 p-4">
        <div className="mb-3 flex items-center justify-between gap-3 pl-3">
          <h2 className="font-semibold">{t('Saved models', '已保存的模型')}</h2>
          <button className="flex items-center gap-1.5 rounded-lg px-3 py-2 font-semibold text-accent hover:bg-tint"
            onClick={() => edit(null)}>
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none"
              stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M8 2v12 M2 8h12" /></svg>
            {t('Add model', '新增模型')}
          </button>
        </div>
        {!catalog.defaultId && <p role="status" className="mb-3 rounded-lg bg-tint px-3 py-2.5 font-medium text-accent">
          {t('Choose a default model', '请选择默认模型')}
        </p>}
        <ul className="space-y-1">
          {catalog.profiles.map(item => (
            <li key={item.id} className="flex items-center gap-1">
              <button aria-pressed={item.id === activeId} aria-label={t(`Edit ${item.name}`, `编辑 ${item.name}`)}
                onClick={() => edit(item.id)}
                className="grid min-w-0 flex-1 gap-1 rounded-xl px-3 py-2.5 text-left hover:bg-canvas aria-pressed:bg-tint aria-pressed:text-accent">
                <span className="truncate font-semibold">{item.name}</span>
                <span className="truncate text-xs text-muted">{item.modelId} · {new URL(item.baseUrl).host}</span>
              </button>
              {item.id === catalog.defaultId
                ? <span className="flex w-28 items-center justify-center gap-1.5 text-xs font-semibold text-accent">
                    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none"
                      stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M2 7l3 3 7-7" />
                    </svg>
                    {t('Default', '默认模型')}
                  </span>
                : <button className="w-28 rounded-lg py-2.5 text-xs font-semibold text-muted hover:bg-tint hover:text-accent"
                    aria-label={t(`Set ${item.name} as default`, `将 ${item.name} 设为默认模型`)}
                    onClick={() => update('model.default', item)}>
                    {t('Set as default', '设为默认')}
                  </button>}
              <button className="rounded-lg p-2.5 text-muted hover:bg-tint hover:text-accent"
                title={t(`Delete ${item.name}`, `删除 ${item.name}`)}
                onClick={() => update('model.delete', item)}>
                <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none"
                  stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 6h18 M9 6V3h6v3 M5 6l1 15h12l1-15 M10 10v7 M14 10v7" />
                </svg>
              </button>
            </li>
          ))}
        </ul>
        {failed && <p role="alert">{t('Could not update models. Reopen settings.', '模型更新失败，请重新打开设置。')}</p>}
      </section>}
      {(profile || !catalog.profiles.length || selected === null) &&
        <ModelEditor key={`${profile?.id}:${revision}`} profile={profile} saved={revision > 0} onSave={saved} />}
    </>
  );
}

function ModelEditor({ profile, saved, onSave }: {
  profile?: Profile;
  saved: boolean;
  onSave: (value: Catalog) => void;
}) {
  const { t } = usePreferences();
  const [notice, setNotice] = useState<'saved' | 'failed' | undefined>(saved ? 'saved' : undefined);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [baseUrl, setBaseUrl] = useState(profile?.baseUrl ?? '');
  const normalized = normalizeBaseUrl(baseUrl);
  const local = normalized && isLoopback(new URL(normalized));
  const changed = profile && normalized !== profile.baseUrl;
  const keepKey = profile?.hasKey && !changed;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const draft: Draft = {
      id: profile?.id, provider: 'custom', name: String(data.get('name')), baseUrl,
      modelId: String(data.get('modelId')), apiKey: String(data.get('apiKey')),
    };
    setSaving(true);
    const result = normalizeBaseUrl(draft.baseUrl) && await requestCatalog({ type: 'model.save', draft });
    setSaving(false);
    if (!result) return setNotice('failed');
    onSave(result);
  }

  return (
    <>
      <form className="panel p-6 sm:p-7" onSubmit={submit}
        onChange={() => { setDirty(true); setNotice(undefined); }}>
        <h2 className="text-base font-semibold">{t('OpenAI-compatible service', '兼容 OpenAI 的服务')}</h2>
        <fieldset disabled={saving} className="mt-5 grid gap-5 sm:grid-cols-2">
          <label className="font-medium">{t('Display name', '显示名称')}
            <input className={field} name="name" defaultValue={profile?.name} placeholder={t('Reading', '日常阅读')} required />
          </label>
          <label className="font-medium">{t('Model ID', '模型 ID')}
            <input className={field} name="modelId" defaultValue={profile?.modelId} placeholder="example-chat" spellCheck={false} required />
          </label>
          <label className="font-medium sm:col-span-2">{t('Base URL', '服务地址（Base URL）')}
            <input className={field} name="baseUrl" type="url" value={baseUrl} onChange={e => setBaseUrl(e.target.value)} placeholder="https://api.example.com/v1" spellCheck={false} required />
          </label>
          <div className="sm:col-span-2">
            <label className="font-medium">{t('API key', 'API 密钥')}
              <input className={field} name="apiKey" key={baseUrl} type="password" autoComplete="new-password"
                placeholder={keepKey ? '••••••••••••' : ''} required={!keepKey && !local} />
            </label>
            {local && !keepKey && <p className="mt-2 text-xs leading-relaxed text-muted">
              {t('Optional for local services that allow access without a key.', '本机服务允许免密访问时可留空。')}
            </p>}
            {changed && <p className="mt-2 text-accent">
              {t('Enter the key again to use it at this address.', '服务地址已更改，请重新输入密钥。')}
            </p>}
            <p className="mt-2 text-xs leading-relaxed text-muted">
              {t('Your key is stored unencrypted in this Chrome profile and never synced.', '密钥以未加密形式保存在本机 Chrome 配置中，不会同步。')}
            </p>
          </div>
        </fieldset>
        <div className="mt-6 flex flex-wrap items-center justify-end gap-4">
          {notice === 'saved' && <span role="status" className="text-accent">{t('Model saved', '模型已保存')}</span>}
          {notice === 'failed' && <span role="alert">{t('Check the HTTPS address and all fields.', '请检查 HTTPS 地址和所有字段。')}</span>}
          <button className="primary" disabled={saving}>{t('Save model', '保存模型')}</button>
        </div>
      </form>
      {profile && <Sample profile={profile} dirty={dirty} />}
    </>
  );
}
