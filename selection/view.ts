export function createSelectionView(translate: () => void, close: () => void) {
  const host = document.createElement('div');
  host.dataset.transhin = 'selection';
  host.style.cssText = 'all:initial!important;position:fixed!important;z-index:2147483647!important';
  const shadow = host.attachShadow({ mode: 'open' });

  function control(label: string, caption: string, action: () => void) {
    const button = document.createElement('button');
    button.type = 'button';
    button.title = button.ariaLabel = label;
    button.textContent = caption;
    button.style.cssText = 'border:none;border-radius:9px;background:#1d4ed8;color:white;box-shadow:0 2px 8px #0003;cursor:pointer;font:600 15px/32px system-ui;width:32px;padding:0';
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
  dialog.style.cssText = 'display:flex;align-items:flex-start;gap:12px;background:white;color:#172033;box-shadow:0 4px 24px #0003;padding:12px;border-radius:12px;font:14px/1.6 system-ui;max-width:min(320px,80vw)';
  const output = document.createElement('div');
  output.style.cssText = 'white-space:pre-wrap;overflow-wrap:anywhere;overflow:auto;max-height:55vh';
  dialog.append(output, control('Close', '×', close));

  function place(range: Range, node: HTMLElement) {
    shadow.replaceChildren(node);
    document.documentElement.append(host);
    const rect = range.getBoundingClientRect();
    const { width, height } = host.getBoundingClientRect();
    host.style.setProperty('left', Math.max(4, Math.min(innerWidth - width - 4, rect.right)) + 'px', 'important');
    const top = rect.bottom + height + 4 < innerHeight ? rect.bottom + 4 : Math.max(4, rect.top - height - 4);
    host.style.setProperty('top', top + 'px', 'important');
  }

  return {
    show: (range: Range) => place(range, button),
    display(range: Range, text: string, error = false) {
      output.setAttribute('role', error ? 'alert' : 'status');
      output.textContent = text;
      place(range, dialog);
    },
    close: () => host.remove(),
  };
}
