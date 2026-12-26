import { prose, protect, protectMarkers, restoreCode } from './code';

const excluded = [
  '[hidden]', '[aria-hidden="true" i]', '[inert]', '[contenteditable]:not([contenteditable="false" i])', '[data-transhin]',
  '.sr-only', '.visually-hidden', '.screen-reader-text', 'summary', 'details:not([open])',
  'nav', 'menu', 'form', 'button', 'input', 'select', 'textarea', 'label', 'output', 'datalist', 'progress', 'meter',
  'script', 'style', 'template', 'noscript', 'pre', 'svg', 'canvas', 'iframe',
  'math', 'mjx-container', '.katex', '.MathJax', '.mwe-math-element',
  // Hacker News uses unlabelled table rows and spans for its menus and story controls.
  '#hnmain :is(.pagetop, .yclinks, .subtext, .sitebit, .morelink)',
  '.cm-editor', '.CodeMirror', '.monaco-editor', '.ace_editor',
  ...[
    'navigation', 'menu', 'menubar', 'menuitem', 'menuitemcheckbox', 'menuitemradio',
    'button', 'toolbar', 'tablist', 'tab', 'checkbox', 'radio', 'radiogroup', 'switch', 'slider',
    'scrollbar', 'progressbar', 'meter',
    'form', 'search', 'searchbox', 'textbox', 'combobox', 'spinbutton', 'listbox', 'option', 'tree', 'treeitem', 'math',
  ].map(role => `[role~="${role}" i]`),
].join(',');

export const literalElements = 'code,kbd,samp,time,[role~="code" i]';
export const blocks = [
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', '[role="heading"]', 'p', 'blockquote',
  'li', 'dt', 'dd', 'td', 'th', 'caption', 'figcaption', 'article', 'main', 'section', 'div',
  'ol', 'ul', 'dl', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'figure', 'aside', 'header', 'footer',
].join(',');

function clipped(node: Element, style: CSSStyleDeclaration) {
  // Fully cropped labels are commonly used for screen readers. Do not cull by viewport.
  if (style.clip.startsWith('rect(')) {
    const [top, right, bottom, left] = style.clip.slice(5, -1).split(',').map(parseFloat);
    if (bottom! <= top! || right! <= left!) return true;
  }
  if (style.transform !== 'none' || style.scale !== 'none') {
    const { width, height } = node.getBoundingClientRect();
    if (!width || !height) return true;
  }
  if (style.clipPath === 'none') return false;
  // Arbitrary paths (including degenerate polygons) can hide every glyph
  // without changing the layout box. Only simple insets can be checked here.
  if (!style.clipPath.startsWith('inset(')) return true;
  const edges = style.clipPath.slice(6, -1).split(' ');
  if (edges.length > 4 || edges.some(edge => !Number.isFinite(parseFloat(edge)))) return true;
  const [top = '', right = top, bottom = top, left = right] = edges;
  const { width, height } = node.getBoundingClientRect();
  const pixels = (edge: string, size: number) =>
    edge.endsWith('%') ? parseFloat(edge) * size / 100 : parseFloat(edge);
  return pixels(top, height) + pixels(bottom, height) >= height
    || pixels(right, width) + pixels(left, width) >= width;
}

function visible(node: Element): boolean {
  if (!node.checkVisibility) return true;
  const style = getComputedStyle(node);
  // checkVisibility accounts for ancestors but can miss the node's own hidden contents.
  if (style.contentVisibility === 'hidden' || style.visibility !== 'visible'
    || clipped(node, style) || style.opacity === '0') return false;
  // display:contents has no box of its own, but its children can still be readable.
  if (style.display === 'contents') return true;
  if (!node.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
  return !(style.height === '0px' && /^(hidden|clip)$/.test(style.overflowY))
    && !(style.width === '0px' && /^(hidden|clip)$/.test(style.overflowX));
}

function readingText(child: ChildNode, code?: string[]): string {
  if (child.nodeType === child.TEXT_NODE) {
    const parent = child.parentElement;
    if (parent?.checkVisibility && getComputedStyle(parent).fontSize === '0px') return '';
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

const weekday = /\b(?:mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\b/i;
const month = /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/i;

function translatable(text: string) {
  const words = prose(text).trim();
  if (!/\p{L}/u.test(words)) return false;
  if (/^\d{4}-\d\d-\d\dT[\d:.+-]+Z?$/i.test(words)) return false;
  if (/^(?:\d{4}年)?\d{1,2}月(?:\d{1,2}[日号號])?(?:\s*(?:星期|週|周)[一二三四五六日天])?$|^\d{4}年$/.test(words)) return false;
  const numericDate = words.replace(weekday, ' ').replace(month, ' ').replace(/(\d)(st|nd|rd|th)\b/i, '$1');
  return !(/\d/.test(words) && /^[\s\d.,/-]+$/.test(numericDate));
}

type Passage = { node: HTMLElement; start: ChildNode; end: ChildNode; text: string; code: string[] };
export type ReadingUnit = Passage & { id: string };

// Flush before a nested block so an item's translation stays above its sublist.
function passages(node: HTMLElement, collect: (passage: Passage) => void, descend: boolean) {
  let text = '';
  let code: string[] = [];
  let start: ChildNode | undefined;
  let end: ChildNode | undefined;
  function flush() {
    const normalized = text.replace(/\s+/g, ' ').trim();
    if (start && end && translatable(normalized)) collect({ node, start, end, text: normalized, code });
    text = '';
    start = undefined;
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
    if (part.trim()) {
      start ??= child;
      end = child;
    }
  }
  flush();
}

export function readDocument(doc = document): ReadingUnit[] {
  // Content scripts on HTTP pages cannot use crypto.randomUUID().
  const task = crypto.getRandomValues(new Uint32Array(2)).join('-');
  const units: ReadingUnit[] = [];
  if (doc.body && readable(doc.body)) {
    passages(doc.body, passage => units.push({ ...passage, id: `${task}-${units.length}` }), true);
  }
  return units;
}

export function readable(node: HTMLElement) {
  if (node.isContentEditable || node.closest(excluded)) return false;
  for (let ancestor: Element | null = node; ancestor; ancestor = ancestor.parentElement) {
    if (!visible(ancestor)) return false;
  }
  return true;
}

export function isCurrent(unit: ReadingUnit) {
  const { node, end, text } = unit;
  if (node.ownerDocument !== document || !node.isConnected || !readable(node)) return false;
  let current = false;
  passages(node, passage => {
    if (passage.end === end && passage.text === text && passage.code.length === unit.code.length
      && passage.code.every((literal, i) => literal === unit.code[i])) current = true;
  }, false);
  return current;
}

// A flex item needs a new line while remaining inside the original heading, list or cell.
// Scope wrapping to rows with our direct child and leave the site's inline styles intact.
export function prepareLayout() {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(':has(> span[data-transhin="row"]) { flex-wrap: wrap !important }');
  document.adoptedStyleSheets.push(sheet);
  return () => {
    const index = document.adoptedStyleSheets.indexOf(sheet);
    if (index >= 0) document.adoptedStyleSheets.splice(index, 1);
  };
}

export function insertOutput(unit: ReadingUnit, output: HTMLElement) {
  output.dataset.transhin = '';
  const style = unit.node.ownerDocument.defaultView?.getComputedStyle?.(unit.node);
  if (style?.display.endsWith('flex') && style.flexDirection.startsWith('row')) {
    output.dataset.transhin = 'row';
    output.style.setProperty('flex', '0 0 100%', 'important');
  } else if (style?.display.endsWith('grid')) {
    output.style.setProperty('grid-column', '1 / -1', 'important');
  }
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
