import { useState, type FormEvent } from 'react';
import { normalizeBaseUrl, requestCatalog, testTranslation, type Catalog, type Draft, type ProbeResult, type Profile } from '../models/profile';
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

  const host = new URL(profile.baseUrl).host;
  const errors = {
    permission: t(`Allow access to ${host} to test this model.`, `请允许访问 ${host} 后再试译。`),
    auth: t('Check your API key and model permissions.', '请检查 API 密钥和模型访问权限。'),
    network: t('Could not connect. Check the address and your network.', '连接失败。请检查地址和网络。'),
    invalid: t('No complete translation. Check the address and model ID.', '未收到完整译文，请检查地址和模型 ID。'),
  };

  return (
    <section className="panel mt-5 space-y-3 p-6 sm:p-7">
      <h2 className="text-base font-semibold">{t('Sample translation', '试译示例')}</h2>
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
  const [revision, setRevision] = useState(0);
  if (error) return <p role="alert">{t('Unable to load models. Reopen settings.', '模型加载失败，请重新打开设置。')}</p>;
  if (!catalog) return null;
  const profile = catalog.profiles[0];
  return <ModelEditor key={revision} profile={profile} saved={revision > 0} onSave={value => {
    setCatalog(value);
    setRevision(revision + 1);
  }} />;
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
  const changed = profile && normalizeBaseUrl(baseUrl) !== profile.baseUrl;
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
                placeholder={keepKey ? '••••••••••••' : ''} required={!keepKey} />
            </label>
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
