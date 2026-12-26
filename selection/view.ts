import type { SelectionSettings } from './settings';

export function createSelectionView(translate: () => void, close: () => void) {
  const host = document.createElement('div');
  host.dataset.transhin = 'selection';
  host.style.cssText = 'all:initial!important;position:fixed!important;z-index:2147483647!important;width:max-content!important';
  const shadow = host.attachShadow({ mode: 'open' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    section {
      display: flex; flex-direction: column; gap: 12px; box-sizing: border-box;
      background: light-dark(white, #192439); color: light-dark(#172033, #f1f5f9);
      font: 15px/1.6 system-ui; padding: 14px;
      width: min(340px, 100vw - 12px); max-height: calc(100vh - 12px);
      border-radius: 14px; box-shadow: 0 4px 24px #0003;
    }
    div { white-space: pre-wrap; overflow-wrap: anywhere; overflow: auto;
      max-height: 55vh; overscroll-behavior: contain; user-select: text; }
    footer { display: flex; flex: none; gap: 8px; align-items: center; }
    span { flex: 1; font-size: 13px; }
    button {
      cursor: pointer; background: #1d4ed8; color: white; border: none; border-radius: 9px;
      padding: 0 10px; min-width: 32px; font: 600 14px/32px system-ui;
    }
    button:hover { background: #1e40af; }
    button:focus-visible, div:focus-visible { outline: 2px solid light-dark(#2563eb, #93c5fd); outline-offset: 2px; }
  `);
  shadow.adoptedStyleSheets = [sheet];

  function control(label: string, caption: string, action: () => void) {
    const button = document.createElement('button');
    button.type = 'button';
    button.title = button.ariaLabel = label;
    button.textContent = caption;
    button.addEventListener('mousedown', event => event.preventDefault());
    button.addEventListener('click', event => {
      if (!event.isTrusted) return;
      event.stopPropagation();
      action();
    });
    return button;
  }

  const button = control('Translate selection', '译', translate);
  const dialog = document.createElement('section');
  dialog.setAttribute('role', 'dialog');
  dialog.ariaLabel = 'Transhin';
  const output = document.createElement('div');
  output.tabIndex = 0;
  const footer = document.createElement('footer');
  const dismiss = control('Close', '×', close);
  dialog.append(output, footer);

  function t(en: string, zh: string) {
    return host.lang === 'zh-CN' ? zh : en;
  }

  function escape(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !event.isTrusted) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    close();
  }

  function outside(event: MouseEvent) {
    if (event.isTrusted && !event.composedPath().includes(host)) close();
  }

  let anchor: Range | undefined;
  function reposition() {
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    const { width, height } = host.getBoundingClientRect();
    host.style.setProperty('left', Math.max(4, Math.min(innerWidth - width - 4, rect.right)) + 'px', 'important');
    const top = rect.bottom + height + 8 <= innerHeight ? rect.bottom + 4 : rect.top - height - 4;
    host.style.setProperty('top', Math.max(4, Math.min(innerHeight - height - 4, top)) + 'px', 'important');
  }

  function place(range: Range, node: HTMLElement) {
    if (shadow.firstChild !== node) shadow.replaceChildren(node);
    if (!host.isConnected) document.documentElement.append(host);
    anchor = range;
    reposition();
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
  }

  return {
    t,
    appearance({ language, theme }: NonNullable<SelectionSettings>) {
      host.lang = language;
      host.style.setProperty('color-scheme', theme === 'system' ? 'light dark' : theme, 'important');
      button.title = button.ariaLabel = t('Translate selection', '翻译选中文本');
      dismiss.title = dismiss.ariaLabel = t('Close', '关闭');
    },
    selectingResult() {
      const range = getSelection()?.getComposedRanges({ shadowRoots: [shadow] })[0];
      return !!range && dialog.contains(range.startContainer) && dialog.contains(range.endContainer);
    },
    show: (range: Range) => place(range, button),
    display(range: Range, text: string, state: 'success' | 'pending' | 'error' = 'success', retry?: () => void) {
      output.setAttribute('role', state === 'error' ? 'alert' : 'status');
      output.textContent = text;
      output.scrollTop = 0;
      const notice = document.createElement('span');
      notice.setAttribute('role', 'status');
      footer.replaceChildren(notice);
      if (state === 'success') {
        const label = t('Copy', '复制');
        footer.append(control(label, label, async () => {
          try {
            await navigator.clipboard.writeText(text);
            notice.textContent = t('Copied', '已复制');
          } catch {
            notice.textContent = t('Copy failed. Select and copy manually.', '复制失败，请选取译文后手动复制。');
          }
          if (notice.isConnected) reposition();
        }));
      }
      if (retry) {
        const label = t('Retry', '重试');
        footer.append(control(label, label, retry));
      }
      footer.append(dismiss);
      place(range, dialog);
      window.addEventListener('keydown', escape, true);
      window.addEventListener('click', outside, true);
    },
    close() {
      anchor = undefined;
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition, true);
      window.removeEventListener('keydown', escape, true);
      window.removeEventListener('click', outside, true);
      host.remove();
      shadow.replaceChildren();
      output.replaceChildren();
      footer.replaceChildren();
    },
  };
}
