import {
  appendFormatted, inlineKind, linkTarget, sourceFormats, translatedFormats, type InlineFormat, type LinkTarget,
} from './formats';
import { applyEdits, codeMarkers, editedPosition, expandMarkers, marker, prose, protect, type TextEdit } from './code';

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

// Overflow clips the text, even when the ancestor's own box has a positive
// area. Intersect only clipping axes, never the viewport or scrollable areas.
export function readableText(node: Node) {
  const parent = node.parentElement;
  if (!parent?.checkVisibility) return true;
  if (getComputedStyle(parent).fontSize === '0px') return false;
  let left = -Infinity, top = -Infinity, right = Infinity, bottom = Infinity;
  for (let element: Element | null = parent; element; element = element.parentElement) {
    const style = getComputedStyle(element);
    const cropX = /^(hidden|clip)$/.test(style.overflowX);
    const cropY = /^(hidden|clip)$/.test(style.overflowY);
    if ((!cropX && !cropY) || style.display === 'contents') continue;
    const rect = element.getBoundingClientRect();
    if (cropX) {
      left = Math.max(left, rect.left + element.clientLeft);
      right = Math.min(right, rect.left + element.clientLeft + element.clientWidth);
    }
    if (cropY) {
      top = Math.max(top, rect.top + element.clientTop);
      bottom = Math.min(bottom, rect.top + element.clientTop + element.clientHeight);
    }
  }
  if (left === -Infinity && top === -Infinity) return true;
  const range = node.ownerDocument!.createRange();
  range.selectNodeContents(node);
  const lines = [...range.getClientRects()];
  // A single nowrap line may contain a fully hidden suffix. A partial
  // intersection does not prove that the whole text node is readable.
  return lines.length > 0 && lines.every(line =>
    line.left >= left && line.right <= right && line.top >= top && line.bottom <= bottom);
}

type Buffer = {
  text: string;
  commands?: Map<number, string>;
  formats?: InlineFormat[];
  breaks?: number[];
  links?: Map<string, LinkTarget>;
};

// Only record the position of an interruption in readable prose. Do not
// collect hidden text or introduce characters into the model's input.
function interrupt(buffer: Buffer) {
  const offset = buffer.text.length;
  if (offset && buffer.breaks?.at(-1) !== offset) buffer.breaks?.push(offset);
}

function readingText(child: ChildNode, buffer: Buffer) {
  const { commands, formats } = buffer;
  if (child.nodeType === child.TEXT_NODE) {
    if (!readableText(child)) return interrupt(buffer);
    const text = child.textContent ?? '';
    if (!commands) buffer.text += text;
    else {
      const part = text.replace(/\s+/g, ' ');
      buffer.text += !buffer.text || buffer.text.endsWith(' ') ? part.trimStart() : part;
    }
    return;
  }
  if (child.nodeType !== child.ELEMENT_NODE) return;
  const element = child as Element;
  if (element.hasAttribute('data-transhin')) return;
  if (element.matches(excluded) || !visible(element)) return interrupt(buffer);
  if (element.tagName === 'BR') {
    if (!commands || (buffer.text && !buffer.text.endsWith(' '))) buffer.text += ' ';
    return;
  }
  const kind = formats && inlineKind(element);
  const format = kind && { id: `f${formats!.length}`, kind, start: buffer.text.length, end: 0 };
  if (format) formats!.push(format);
  if (commands && element.matches(literalElements)) {
    const literal = { text: '' };
    for (const part of element.childNodes) readingText(part, literal);
    if (literal.text) {
      commands.set(buffer.text.length, literal.text);
      buffer.text += marker(commands.size - 1);
    } else interrupt(buffer);
  } else {
    for (const part of element.childNodes) readingText(part, buffer);
  }
  if (format) {
    if (buffer.text[format.start] === ' ') format.start++;
    format.end = buffer.text.length - Number(buffer.text.endsWith(' '));
    if (format.end <= format.start) formats!.pop();
    else if (format.kind === 'a') {
      const link = linkTarget(element as HTMLAnchorElement);
      if (link) (buffer.links ??= new Map()).set(format.id, link);
    }
  }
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

type Passage = Omit<Buffer, 'commands'> & { node: HTMLElement; start: ChildNode; end: ChildNode; code: string[] };
export type ReadingUnit = Passage & { id: string; separatedFrom?: string; siblings?: { text: string; offset: number } };

// Reuse within a task ignores the host nodes and local link targets.
export function inputKey({ text, code, formats, breaks }: Passage) {
  return JSON.stringify([text, code, formats, breaks]);
}

// Flush before a nested block so an item's translation stays above its sublist.
function passages(node: HTMLElement, collect: (passage: Passage) => void, descend: boolean) {
  const emptyBuffer = () => ({
    text: '', commands: new Map<number, string>(), formats: [] as InlineFormat[], breaks: [] as number[],
    links: undefined as Buffer['links'],
  });
  let buffer = emptyBuffer();
  let start: ChildNode | undefined;
  let end: ChildNode | undefined;
  function flush() {
    const text = buffer.text.trimEnd();
    if (start && end && translatable(text)) {
      // Page text can spell a marker across several inline elements. Only
      // positions recorded while reading commands refer to real commands.
      const code: string[] = [];
      const edits: TextEdit[] = [];
      for (const { index, 0: token } of text.matchAll(codeMarkers)) {
        const command = buffer.commands.get(index);
        const replacement = protect(code, command ?? token);
        if (!command || token !== replacement) edits.push({ start: index, end: index + token.length, replacement });
      }
      const source = applyEdits(text, edits, buffer.formats);
      const breaks = buffer.breaks.filter(point => point < text.length)
        .flatMap(point => editedPosition(edits, point) ?? []);
      let formats = sourceFormats(source.text, source.formats ?? []);
      if (formats && code.length) {
        const literal = expandMarkers(source.text, code, undefined, formats);
        if (!literal || !sourceFormats(literal.text, literal.formats ?? [])) formats = undefined;
      }
      collect({ node, start, end, text: source.text, code, formats,
        links: buffer.links,
        breaks: breaks.length ? breaks : undefined });
    }
    buffer = emptyBuffer();
    start = undefined;
    end = undefined;
  }
  for (const child of node.childNodes) {
    if (child.nodeType === child.ELEMENT_NODE) {
      const block = child as HTMLElement;
      if (block.hasAttribute('data-transhin')) continue;
      if (block.matches(excluded)) {
        interrupt(buffer);
        continue;
      }
      // A custom or legacy wrapper can contain several independent semantic blocks.
      if (!block.matches(literalElements) && (block.matches(blocks) || block.querySelector(blocks))) {
        if (!visible(block)) {
          interrupt(buffer);
          continue;
        }
        flush();
        if (descend) passages(block, collect, true);
        continue;
      }
    }
    const offset = buffer.text.length;
    readingText(child, buffer);
    if (buffer.text.slice(offset).trim()) {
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

// A CSS rule can hide only the source inside a still-visible container.
// Probe this container without descending into other reading units.
export function readableInputs(node: HTMLElement) {
  if (!readable(node)) return '';
  const inputs: string[] = [];
  passages(node, passage => inputs.push(inputKey(passage)), false);
  return inputs.join('\n');
}

export function sameFormats(a: Passage, b: Passage) {
  return JSON.stringify(a.formats) === JSON.stringify(b.formats);
}

export function isCurrent(unit: ReadingUnit) {
  const { node, end, text } = unit;
  if (node.ownerDocument !== document || !node.isConnected || !readable(node)) return false;
  let current = false;
  passages(node, passage => {
    if (passage.end === end && passage.text === text && sameFormats(passage, unit)
      && passage.breaks?.join() === unit.breaks?.join()
      && passage.code.length === unit.code.length
      && passage.code.every((literal, i) => literal === unit.code[i])) current = true;
  }, false);
  return current;
}

// A flex item needs a new line while remaining inside the original heading, list or cell.
// Scope wrapping to rows with our direct child and leave the site's inline styles intact.
export function prepareLayout() {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    :has(> span[data-transhin="row"]) { flex-wrap: wrap !important }
    span[data-transhin] :is(a, strong, b, em, i, del, s, code, samp, kbd, time) {
      all: revert !important;
      font-size: inherit !important;
      line-height: inherit !important;
      color: inherit !important;
      white-space: pre-wrap !important;
      overflow-wrap: anywhere !important;
    }
  `);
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

export function render(unit: ReadingUnit, text: string, formats?: InlineFormat[]) {
  const checked = translatedFormats(unit, text, formats);
  const restored = expandMarkers(text, unit.code, undefined, checked);
  if (!restored) return;
  const output = unit.node.ownerDocument.createElement('span');
  output.style.cssText = 'all:unset!important;display:block!important;opacity:0.85!important;'
    + 'white-space:pre-wrap!important;overflow-wrap:anywhere!important;text-transform:none!important';
  // A literal can join the adjacent text into a single grapheme.
  const ranges = sourceFormats(restored.text, restored.formats ?? []);
  if (ranges) appendFormatted(output, restored.text, ranges, unit.links);
  else output.textContent = restored.text;
  insertOutput(unit, output);
  // A more specific page rule can still hide a generated inline element.
  if (ranges && [...output.querySelectorAll('*')].some(element => !visible(element))) {
    output.textContent = restored.text;
  }
  return output;
}
