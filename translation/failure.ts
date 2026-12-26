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
  const label = document.createTextNode(chinese ? '重试' : 'Retry');
  button.append(label);
  const message = document.createTextNode(chinese ? '翻译失败。' : 'Translation failed. ');
  let pending = false;
  button.addEventListener('click', event => {
    // A page can invoke a click or move the real control to unrelated content.
    if (!event.isTrusted || pending || button.parentNode !== hint || unit.end.nextSibling !== hint) return;
    event.preventDefault();
    event.stopPropagation();
    pending = true;
    button.disabled = true;
    label.remove();
    button.replaceWith(...button.childNodes);
    message.data = chinese ? '正在重试…' : 'Retrying…';
    retry();
  });
  hint.append(message, button);
  insertOutput(unit, hint);
  return hint;
}
