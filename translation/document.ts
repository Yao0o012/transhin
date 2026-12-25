const excluded = [
  '[hidden]', '[aria-hidden="true"]', '[inert]', '[contenteditable]', '[data-transhin]',
  'nav', 'menu', 'form', 'button', 'input', 'select', 'textarea', 'label', 'output',
  'script', 'style', 'template', 'noscript', 'pre', 'code', 'math', 'svg',
  '[role="navigation"]', '[role="menu"]', '[role="menubar"]', '[role="menuitem"]',
  '[role="button"]', '[role="textbox"]', '[role="searchbox"]', '[role="toolbar"]',
].join(',');

function visible(node: Element) {
  return node.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    && node.getClientRects().length > 0;
}

function readingText(node: Element): string {
  let text = '';
  for (const child of node.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) text += child.textContent;
    if (child instanceof Element && !child.matches(excluded) && visible(child)) {
      text += child.tagName === 'BR' ? ' ' : readingText(child);
    }
  }
  return text;
}

export type ReadingUnit = { node: HTMLElement; id: string; text: string };

function source(node: HTMLElement) {
  if (node.ownerDocument !== document || !node.isConnected || node.isContentEditable
    || node.closest(excluded) || !visible(node)) return '';
  return readingText(node).trim();
}

export function readDocument(): ReadingUnit[] {
  // Content scripts on HTTP pages cannot use crypto.randomUUID().
  const task = crypto.getRandomValues(new Uint32Array(2)).join('-');
  return Array.from(document.querySelectorAll('p'), (node, index) => ({
    node, id: `${task}-${index}`, text: source(node),
  })).filter(unit => unit.text);
}

export function isCurrent(unit: ReadingUnit) {
  return source(unit.node) === unit.text;
}

export function render(unit: ReadingUnit, text: string) {
  const output = document.createElement('span');
  output.dataset.transhin = '';
  output.style.cssText = 'all:unset!important;display:block!important;opacity:0.85!important';
  output.textContent = text;
  unit.node.append(output);
  return output;
}
