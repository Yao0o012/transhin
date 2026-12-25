import { prose, protect, protectMarkers, restoreCode } from './code';

const excluded = [
  '[hidden]', '[aria-hidden="true"]', '[inert]', '[contenteditable]', '[data-transhin]',
  '.sr-only', '.visually-hidden', '.screen-reader-text', 'summary',
  'nav', 'menu', 'form', 'button', 'input', 'select', 'textarea', 'label', 'output', 'datalist',
  'script', 'style', 'template', 'noscript', 'pre', 'svg', 'canvas', 'iframe',
  'math', 'mjx-container', '.katex', '.MathJax', '.mwe-math-element',
  // Hacker News uses unlabelled table rows and spans for its menus and story controls.
  '#hnmain :is(.pagetop, .yclinks, .subtext, .sitebit, .morelink)',
  '.cm-editor', '.CodeMirror', '.monaco-editor', '.ace_editor',
  ...[
    'navigation', 'menu', 'menubar', 'menuitem', 'menuitemcheckbox', 'menuitemradio',
    'button', 'toolbar', 'tablist', 'tab', 'checkbox', 'radio', 'switch', 'slider',
    'form', 'search', 'searchbox', 'textbox', 'combobox', 'spinbutton', 'listbox', 'math',
  ].map(role => `[role~="${role}"]`),
].join(',');

const literalElements = 'code,kbd,samp,time,[role="code"]';
const blocks = [
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', '[role="heading"]', 'p', 'blockquote',
  'li', 'dt', 'dd', 'td', 'th', 'caption', 'figcaption', 'article', 'main', 'section', 'div',
  'ol', 'ul', 'dl', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'figure', 'aside', 'header', 'footer',
].join(',');

function visible(node: Element): boolean {
  if (node.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) !== false) return true;
  // display:contents has no box of its own, but its children can still be readable.
  return getComputedStyle(node).display === 'contents' && !!node.parentElement && visible(node.parentElement);
}

function readingText(child: ChildNode, code?: string[]): string {
  if (child.nodeType === child.TEXT_NODE) {
    const text = child.textContent ?? '';
    return code ? protectMarkers(text, code) : text;
  }
  if (child.nodeType !== child.ELEMENT_NODE) return '';
  const element = child as Element;
  if (element.matches(excluded) || !visible(element)) return '';
  if (element.tagName === 'BR') return ' ';
  if (code && element.matches(literalElements)) {
    const literal = readingText(child);
    return literal && protect(code, literal);
  }
  return Array.from(element.childNodes, part => readingText(part, code)).join('');
}

const month = /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/i;

function translatable(text: string) {
  const words = prose(text).trim();
  if (!/\p{L}/u.test(words)) return false;
  if (/^\d{4}-\d\d-\d\dT[\d:.+-]+Z?$/i.test(words)) return false;
  if (/^(?:\d{4}年)?\d{1,2}月(?:\d{1,2}[日号號])?$|^\d{4}年$/.test(words)) return false;
  return !(/\d/.test(words) && /^[\s\d.,-]+$/.test(words.replace(month, ' ')));
}

type Passage = { node: HTMLElement; end: ChildNode; text: string; code: string[] };
export type ReadingUnit = Passage & { id: string };

// Flush before a nested block so an item's translation stays above its sublist.
function passages(node: HTMLElement, collect: (passage: Passage) => void, descend: boolean) {
  let text = '';
  let code: string[] = [];
  let end: ChildNode | undefined;
  function flush() {
    const normalized = text.replace(/\s+/g, ' ').trim();
    if (end && translatable(normalized)) collect({ node, end, text: normalized, code });
    text = '';
    end = undefined;
    code = [];
  }
  for (const child of node.childNodes) {
    if (child.nodeType === child.ELEMENT_NODE) {
      const block = child as HTMLElement;
      if (block.matches(excluded)) continue;
      // A custom or legacy wrapper can contain several independent semantic blocks.
      if (!block.matches(literalElements) && (block.matches(blocks) || block.querySelector(blocks))) {
        if (!visible(block)) continue;
        flush();
        if (descend) passages(block, collect, true);
        continue;
      }
    }
    const part = readingText(child, code);
    text += part;
    if (part.trim()) end = child;
  }
  flush();
}

export function readDocument(doc = document): ReadingUnit[] {
  // Content scripts on HTTP pages cannot use crypto.randomUUID().
  const task = crypto.getRandomValues(new Uint32Array(2)).join('-');
  const units: ReadingUnit[] = [];
  if (doc.body && !doc.body.isContentEditable && !doc.body.closest(excluded)) {
    passages(doc.body, passage => units.push({ ...passage, id: `${task}-${units.length}` }), true);
  }
  return units;
}

export function isCurrent(unit: ReadingUnit) {
  const { node, end, text } = unit;
  if (node.ownerDocument !== document || !node.isConnected || node.isContentEditable
    || node.closest(excluded) || !visible(node)) return false;
  let current = false;
  passages(node, passage => {
    if (passage.end === end && passage.text === text && passage.code.length === unit.code.length
      && passage.code.every((literal, i) => literal === unit.code[i])) current = true;
  }, false);
  return current;
}

export function insertOutput(unit: ReadingUnit, output: HTMLElement) {
  output.dataset.transhin = '';
  unit.end.after(output);
}

export function render(unit: ReadingUnit, text: string) {
  const restored = restoreCode(text, unit.code);
  if (restored === undefined) return;
  const output = unit.node.ownerDocument.createElement('span');
  output.style.cssText = 'all:unset!important;display:block!important;opacity:0.85!important;white-space:pre-wrap!important;overflow-wrap:anywhere!important';
  output.textContent = restored;
  insertOutput(unit, output);
  return output;
}
