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
  const status = document.createElement('span');
  status.style.cssText = 'all:unset!important';
  status.append(message);
  let pending = false;
  button.addEventListener('click', event => {
    // A trusted click on a site control moved inside the button also bubbles here.
    if (!event.isTrusted || event.target !== button || pending) return;
    if (button.parentNode !== hint || unit.end.nextSibling !== hint) return;
    event.preventDefault();
    event.stopPropagation();
    pending = true;
    // Keep a neighbouring site control out from under the second click.
    const width = status.offsetWidth + button.offsetWidth;
    status.style.setProperty('display', 'inline-block', 'important');
    status.style.setProperty('min-width', width + 'px', 'important');
    button.disabled = true;
    label.remove();
    button.replaceWith(...button.childNodes);
    message.data = chinese ? '正在重试…' : 'Retrying…';
    retry();
  });
  hint.append(status, button);
  insertOutput(unit, hint);
  return hint;
}
