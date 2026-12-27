import { LimitInput, useLimitSettings } from './useLimitSettings';
import { defaultTokenLimits, loadTokenDraft } from '../usage/limits';
import { usePreferences } from './preferences';

const fields = [
  ['limitPage', 'pageTokenLimit'],
  ['limitDay', 'dailyTokenLimit'],
] as const;

export function TokenLimitSettings() {
  const { t } = usePreferences();
  const { limits, invalid, readInteger, state, edit, save, conflict } = useLimitSettings(loadTokenDraft, defaultTokenLimits);
  if (!limits) return state === 'failed' ? <p role="alert">{t('Could not load token limits.', '无法读取额度设置。')}</p> : null;
  return <form className="panel space-y-4 p-6" noValidate onChange={edit}
    onSubmit={event => {
      event.preventDefault();
      const form = event.currentTarget;
      const next = { ...limits };
      for (const [toggle, name] of fields) {
        next[toggle] = (form.elements.namedItem(toggle) as HTMLInputElement).checked;
        const value = readInteger(event.currentTarget, name);
        if (value === undefined) return;
        next[name] = value;
      }
      void save(form, next);
    }}>
    <h2 className="font-semibold">{t('Token limits', 'Token 额度')}</h2>
    <p className="text-muted">{t(
      'Limits include input and output. Turning a limit off keeps its value and continues counting. Requests already sent can exceed the limit.',
      '额度包括输入和输出。关闭后保留原值并继续计量。已发送请求的实际用量可能超出上限。',
    )}</p>
    <p className="text-muted">{t(
      'For input, we encode the full message array as compact JSON, count its UTF-8 bytes, divide by 3 and round up. We reserve the same amount for output. When the request ends, we use the reported counts. For missing counts we estimate input as above and measure raw model output the same way. With no text or output count, we keep the original output estimate, which can overstate usage.',
      '输入按完整消息数组的紧凑 JSON 计算，将 UTF-8 字节数除以 3 后向上取整。输出预留相同数量。请求结束时按服务报告结算，缺少的输入按上述方法估算，缺少的输出按模型原始输出文本同法估算。没有输出文本和输出用量时沿用输出预估，可能高估用量。',
    )}</p>
    {Object.values(limits).includes(null) && <p role="alert">{t(
      'A saved limit is invalid. Review and save both limits or restore defaults.',
      '已保存的额度设置有误。请核对两项额度后保存，或恢复默认额度。',
    )}</p>}
    <fieldset disabled={state === 'saving'} className="space-y-4">
      {fields.map(([toggle, name]) => (
        <div key={toggle} className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex items-center gap-2">
            <input type="checkbox" name={toggle} key={String(limits[toggle])} defaultChecked={limits[toggle] ?? true} />
            {toggle === 'limitPage' ? t('Limit each page', '启用单页上限') : t('Limit each day', '启用每日上限')}
          </label>
          <label className="flex flex-wrap items-center gap-2">
            {name === 'pageTokenLimit' ? t('Tokens per page', '单页 Token 数') : t('Tokens per day', '每日 Token 数')}
            <LimitInput name={name} max={Number.MAX_SAFE_INTEGER} value={limits[name]} invalid={invalid === name}
              error="limit-error" />
          </label>
        </div>
      ))}
      {invalid && <p role="alert" id="limit-error">{t(
        `Enter a whole number of tokens from 1 to ${Number.MAX_SAFE_INTEGER}.`,
        `请输入 1 到 ${Number.MAX_SAFE_INTEGER} 之间的整数，单位为 Token。`,
      )}</p>}
      <div className="flex flex-wrap items-center gap-4">
        <button className="primary">{t('Save token limits', '保存额度设置')}</button>
        <button type="button" onClick={event => void save(event.currentTarget.form!)}>
          {t('Restore token defaults', '恢复默认额度')}
        </button>
      </div>
    </fieldset>
    {conflict}
    {state === 'saved' && <p role="status">{t('Token limits saved', '已保存额度设置')}</p>}
    {state === 'failed' && <p role="alert">{t('Could not save token limits. Try again.', '无法保存额度设置，请重试。')}</p>}
  </form>;
}
