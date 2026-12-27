import { useEffect, useRef, useState, type FormEvent } from 'react';
import { isLoopback, normalizeBaseUrl, requestCatalog, requestModelList, testTranslation, type Catalog, type Draft, type ListResult, type ProbeResult, type Profile } from '../models/profile';
import { baseUrls, type Provider } from '../models/providers';
import { useModels } from './useModels';
import { modelAdvice } from './modelAdvice';
import { usePreferences } from './preferences';

const field = 'mt-2 w-full rounded-xl border border-line bg-canvas px-3.5 py-2.5 font-normal text-ink placeholder:text-muted/70';

function ModelPicker({ id, baseUrl, provider, modelId, onSelect }: {
  id?: string;
  baseUrl: string;
  provider: Provider;
  modelId: string;
  onSelect: (value: string) => void;
}) {
  const { t } = usePreferences();
  const [result, setResult] = useState<ListResult>();
  const [loading, setLoading] = useState(false);
  const ids = result && 'ids' in result ? result.ids : [];
  const { rate, quota } = modelAdvice(t);
  const host = URL.parse(baseUrl)?.host;
  const errors = {
    rate, quota,
    permission: t(`Allow access to ${host} to load models.`, `请允许访问 ${host} 以获取模型列表。`),
    auth: t('Check your API key and model list permissions.', '请检查 API 密钥和模型列表访问权限。'),
    network: t('Unable to connect to this service.', '无法连接此服务。'),
    invalid: t('Model list unavailable. Check the Base URL.', '模型列表不可用，请检查服务地址。'),
    changed: t('Model settings changed. Reopen Settings and check the model.', '模型配置已更改。请重新打开设置并核对模型。'),
    empty: t('No models returned.', '服务未返回任何模型。'),
  };

  async function load(form: HTMLFormElement) {
    const input = form.elements.namedItem('apiKey') as HTMLInputElement;
    if (!input.reportValidity()) return;
    setLoading(true);
    setResult(undefined);
    setResult(await requestModelList({ id, provider, baseUrl, apiKey: input.value }));
    setLoading(false);
  }

  return (
    <div className="min-w-0 sm:col-span-2">
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-40 flex-1 font-medium">{t('Model ID', '模型 ID')}
          <input className={field} name="modelId" value={modelId} onChange={event => onSelect(event.target.value)}
            placeholder="example-chat" spellCheck={false} required />
        </label>
        <button type="button" disabled={loading} onClick={event => load(event.currentTarget.form!)}
          className="rounded-xl border border-line px-4 py-2.5 font-semibold text-accent hover:bg-tint disabled:opacity-60">
          {loading ? t('Loading…', '正在获取…') : t('Load models', '获取模型列表')}
        </button>
      </div>
      {result && (ids.length ? (
        <>
          <select aria-label={t('Available models', '可选模型')} className={field}
            value={ids.includes(modelId) ? modelId : ''} onChange={event => onSelect(event.target.value)}>
            <option disabled value="">{t('Choose a model or enter an ID above', '选择模型或在上方输入 ID')}</option>
            {ids.map(value => <option key={value} value={value}>{value}</option>)}
          </select>
          <p role="status" className="mt-2 text-xs leading-relaxed text-muted">
            {t('Models loaded. Test translation separately to confirm access.', '已获取模型列表。请单独试译以确认模型能否翻译。')}
          </p>
        </>
      ) : (
        <p role="alert" className="mt-2 leading-relaxed text-muted">
          {errors['error' in result ? result.error : 'empty']} {t('You can enter a model ID manually.', '仍可手动输入模型 ID。')}
        </p>
      ))}
    </div>
  );
}

function Sample({ profile, dirty }: { profile: Profile; dirty: boolean }) {
  const { t } = usePreferences();
  const [result, setResult] = useState<ProbeResult>();
  const [testing, setTesting] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  async function run() {
    setTesting(true);
    setResult(undefined);
    active.current = new AbortController();
    setResult(await testTranslation(profile, active.current.signal, setWaiting));
    active.current = null;
    setWaiting(false);
    setTesting(false);
  }

  const endpoint = new URL(profile.baseUrl);
  const host = endpoint.host;
  const { auth, rate, quota } = modelAdvice(t);
  const errors = {
    rate, quota,
    changed: t('Model settings changed. Reopen Settings and check the model.', '模型配置已更改。请重新打开设置并核对模型。'),
    usageStorage: t('Usage storage unavailable. Statistics may be incomplete. Try again later.',
      '用量存储异常，统计可能不完整。请稍后重试。'),
    dailyLimit: t('Daily limit would be exceeded. Check Usage and performance, then test again.',
      '今天的剩余额度不足以试译。请在「用量与性能」中查看额度后重新试译。'),
    permission: t(`Allow access to ${host} to test this model.`, `请允许访问 ${host} 后再试译。`),
    auth: profile.hasKey
      ? auth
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
        {waiting ? t('Waiting for a translation slot…', '正在等待翻译名额…')
          : testing ? t('Translating…', '正在试译…') : t('Test translation', '测试翻译')}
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
  const [provider, setProvider] = useState<Provider>(profile?.provider ?? 'custom');
  const [modelId, setModelId] = useState(profile?.modelId ?? '');
  const [keyRevision, setKeyRevision] = useState(0);
  const normalized = normalizeBaseUrl(baseUrl);
  const local = normalized && isLoopback(new URL(normalized));
  const changed = profile && (normalized !== profile.baseUrl || provider !== profile.provider);
  const keepKey = profile?.hasKey && !changed;

  function chooseProvider(value: Provider) {
    setProvider(value);
    setBaseUrl(baseUrls[value]);
    setModelId('');
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const draft: Draft = {
      id: profile?.id, provider, name: String(data.get('name')), baseUrl,
      modelId, apiKey: String(data.get('apiKey')),
    };
    setSaving(true);
    const result = normalized && await requestCatalog({ type: 'model.save', draft });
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
          <label className="font-medium">{t('Provider', '服务商')}
            <select className={field} value={provider} onChange={event => chooseProvider(event.target.value as Provider)}>
              <option value="custom">{t('Custom', '自定义')}</option>
              <option value="openai">OpenAI</option>
              <option value="deepseek">DeepSeek</option>
              <option value="gemini">Gemini</option>
              <option value="qwen">{t('Qwen', '通义千问')}</option>
            </select>
          </label>
          <div className="sm:col-span-2">
            <label className="font-medium">{t('Base URL', '服务地址（Base URL）')}
              <input className={field} name="baseUrl" type="url" value={baseUrl} onChange={e => setBaseUrl(e.target.value)} placeholder="https://api.example.com/v1" spellCheck={false} required />
            </label>
            {provider === 'custom' && <p className="mt-2 flex flex-wrap gap-x-5 text-xs leading-relaxed text-muted">
              <span>Ollama · http://localhost:11434/v1</span>
              <span>LM Studio · http://localhost:1234/v1</span>
            </p>}
            {provider === 'qwen' && <p className="mt-2 text-xs leading-relaxed text-muted">
              {t('The preset uses Beijing. For another region or workspace, use its compatible Base URL and matching API key.',
                '预设使用北京地域。其他地域或业务空间请填写对应的兼容模式地址和密钥。')}
            </p>}
          </div>
          <div className="sm:col-span-2">
            <label className="font-medium">{t('API key', 'API 密钥')}
              <input className={field} name="apiKey" key={provider + baseUrl} type="password" autoComplete="new-password"
                onChange={() => setKeyRevision(value => value + 1)}
                placeholder={keepKey ? '••••••••••••' : ''} required={!keepKey && !local} />
            </label>
            {local && !keepKey && <p className="mt-2 text-xs leading-relaxed text-muted">
              {t('Optional for local services that allow access without a key.', '本机服务允许免密访问时可留空。')}
            </p>}
            {changed && profile.hasKey && <p className="mt-2 text-accent">
              {provider !== profile.provider
                ? t('Enter the key again for this provider.', '服务商已更改，请重新输入密钥。')
                : t('Enter the key again to use it at this address.', '服务地址已更改，请重新输入密钥。')}
            </p>}
            <p className="mt-2 text-xs leading-relaxed text-muted">
              {t('Your key is stored unencrypted in this Chrome profile and never synced.', '密钥以未加密形式保存在本机 Chrome 配置中，不会同步。')}
            </p>
          </div>
          <ModelPicker key={provider + baseUrl + ':' + keyRevision}
            id={profile?.id} baseUrl={baseUrl} provider={provider} modelId={modelId} onSelect={setModelId} />
        </fieldset>
        <div className="mt-6 flex flex-wrap items-center justify-end gap-4">
          {notice === 'saved' && <span role="status" className="text-accent">{t('Model saved', '模型已保存')}</span>}
          {notice === 'failed' && <span role="alert">{t('Check all fields. Remote services require HTTPS.', '请检查所有字段。远程服务必须使用 HTTPS。')}</span>}
          <button className="primary" disabled={saving}>{t('Save model', '保存模型')}</button>
        </div>
      </form>
      {profile && <Sample profile={profile} dirty={dirty} />}
    </>
  );
}
