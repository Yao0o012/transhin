import { insertOutput, type ReadingUnit } from './document';
import type { InterfaceLanguage } from './protocol';

export function showFailure(unit: ReadingUnit, language: InterfaceLanguage, retry: () => void) {
  const chinese = language === 'zh-CN';
  const hint = document.createElement('span');
  hint.lang = language;
  hint.style.cssText = 'all:unset!important;display:block!important;font:500 13px/1.6 system-ui!important';
  const button = document.createElement('button');
  button.type = 'button';
  button.style.cssText = 'all:revert!important;color:inherit!important;background:none!important;border:0!important;cursor:pointer!important;text-decoration:underline!important;font:inherit!important';
  button.textContent = chinese ? '重试' : 'Retry';
  let pending = false;
  button.addEventListener('click', event => {
    // A page script must not be able to generate billable requests.
    if (!event.isTrusted || pending) return;
    event.preventDefault();
    event.stopPropagation();
    pending = true;
    button.disabled = true;
    hint.textContent = chinese ? '正在重试…' : 'Retrying…';
    retry();
  });
  hint.append(chinese ? '翻译失败。' : 'Translation failed. ', button);
  insertOutput(unit, hint);
  return hint;
}
