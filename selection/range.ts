import { generatedFragment } from '../translation/outputs';
import { prose, protect, protectMarkers, restoreCode } from '../translation/code';
import { blocks, literalElements, readable, readableText } from '../translation/document';
import { singleWord, wordLookup } from './word';

function safe(element: Element) {
  if (!(element instanceof HTMLElement) || !readable(element)) return false;
  const style = getComputedStyle(element);
  if (style.fontSize === '0px' || style.userSelect === 'none') return false;
  return !element.matches(literalElements) || style.display.startsWith('inline');
}

export function focusedFrame() {
  return document.activeElement?.matches('iframe,frame,object,embed');
}

export function readSelection() {
  // Chromium may keep a previous main-frame range when focus enters an iframe.
  if (focusedFrame()) return;
  const selection = getSelection();
  if (!selection || selection.rangeCount !== 1 || selection.isCollapsed) return;
  const source = readRange(selection.getRangeAt(0));
  if (!source) return;
  // Selection.toString() follows the browser's copy rules, including gaps that
  // Range.toString() silently fills. Compare before trusting our protected text.
  const actual = restoreCode(source.text, source.code);
  const normalize = (text: string) => text.replace(/\s+/g, ' ').trim();
  if (actual && normalize(actual) === normalize(selection.toString())) return source;
}

// Range.toString() can include hidden text and skips empty controls entirely.
// Inspect intersecting elements even when there is no selected text inside them.
export function readRange(range: Range) {
  const root = range.commonAncestorContainer;
  if (!document.body?.contains(root) || document.designMode === 'on') return;
  const code: string[] = [];
  const nodes: Text[] = [];
  const paragraphs: string[] = [];
  let first: { node: Text; offset: number } | undefined;
  let block: Element | null = null;
  let paragraph = '';
  let lineBreak = false;
  let run = '';
  let literal: Element | null = null;

  function flushRun() {
    if (run) paragraph += literal ? protect(code, run) : protectMarkers(run, code);
    run = '';
  }
  function flushParagraph() {
    flushRun();
    if (paragraph.trim()) paragraphs.push(paragraph.replace(/\s+/g, ' ').trim());
    paragraph = '';
  }
  function visit(node: Node): boolean {
    if (!range.intersectsNode(node)) return true;
    if (generatedFragment(node)) return false;
    if (node instanceof Element) {
      if (!safe(node)) return false;
      if (node.tagName === 'BR') {
        flushRun();
        if (lineBreak) flushParagraph();
        else paragraph += ' ';
        lineBreak = true;
      }
      for (const child of node.childNodes) if (!visit(child)) return false;
    } else if (node instanceof Text) {
      const parent = node.parentElement;
      if (!parent || !safe(parent) || !readableText(node)) return false;
      const start = node === range.startContainer ? range.startOffset : 0;
      const value = node.data.slice(start, node === range.endContainer ? range.endOffset : undefined);
      if (!value) return true;
      if (value.trim()) lineBreak = false;
      if (!first && value.trim()) first = { node, offset: start + value.search(/\S/) };
      const current = parent.closest(blocks);
      const token = parent.closest(literalElements);
      if (current !== block) flushParagraph();
      else if (literal !== token) flushRun();
      block = current;
      literal = token;
      run += value;
      nodes.push(node);
    }
    return true;
  }
  if (!visit(root)) return;
  flushParagraph();
  const text = paragraphs.join('\n\n');
  if (!prose(text).trim()) return;
  return { range: range.cloneRange(), nodes, text, code, word: singleWord(text) ? first : undefined };
}

export type SelectedText = NonNullable<ReturnType<typeof readRange>> & {
  lookup?: ReturnType<typeof wordLookup>;
  edges?: ReturnType<typeof cutWords>;
};

// Inspect the nearest readable character locally. An inline wrapper may
// split a word (sup<em>port</em>), but a different block or code never joins it.
function adjacent(node: Text, offset: number, before: boolean) {
  const sibling = before ? 'previousSibling' : 'nextSibling';
  const child = before ? 'lastChild' : 'firstChild';
  let text = before ? node.data.slice(0, offset) : node.data.slice(offset);
  let current: Node = node;
  while (!text) {
    while (!current[sibling]) {
      const parent = current.parentElement;
      if (!parent || parent.matches(blocks) || parent === document.body) return '';
      current = parent;
    }
    current = current[sibling]!;
    if (generatedFragment(current)) return '';
    while (current instanceof Element) {
      if (current.matches(`${blocks},${literalElements},br`) || !safe(current)) return '';
      if (!current[child]) break;
      current = current[child]!;
    }
    if (current instanceof Text) text = readableText(current) ? current.data : '';
  }
  return text;
}

function cutWords({ nodes, range }: SelectedText) {
  const first = nodes[0]!;
  const last = nodes.at(-1)!;
  const start = first === range.startContainer ? range.startOffset : 0;
  const end = last === range.endContainer ? range.endOffset : last.length;
  const startsWord = /^[\p{Script=Latin}\p{Nd}_]/u;
  const endsWord = /[\p{Script=Latin}\p{Nd}_]\p{M}*$/u;
  return {
    cutStart: startsWord.test(first.data.slice(start)) && endsWord.test(adjacent(first, start, true)),
    cutEnd: endsWord.test(last.data.slice(0, end)) && startsWord.test(adjacent(last, end, false)),
  };
}

function lookupOf({ text, word }: SelectedText) {
  return word && wordLookup(text, word.node, word.offset);
}

// A passive selection must not scan any surrounding prose.
export function readLookup(): SelectedText | undefined {
  const source = readSelection();
  if (source) return source.word
    ? { ...source, lookup: lookupOf(source) }
    : { ...source, edges: cutWords(source) };
}

export function matches(source: SelectedText, next?: SelectedText) {
  if (!next || next.text !== source.text) return false;
  if (source.edges) {
    const { cutStart, cutEnd } = cutWords(next);
    if (cutStart !== source.edges.cutStart || cutEnd !== source.edges.cutEnd) return false;
  }
  if (source.lookup) {
    const lookup = lookupOf(next);
    const { wholeWord, context } = source.lookup;
    if (wholeWord !== lookup?.wholeWord || context?.sentence !== lookup.context?.sentence
      || context?.offset !== lookup.context?.offset) return false;
  }
  return source.word?.offset === next.word?.offset
    && source.nodes.length === next.nodes.length && source.nodes.every((node, i) => node === next.nodes[i])
    && source.code.length === next.code.length && source.code.every((word, i) => word === next.code[i])
    && source.range.startOffset === next.range.startOffset && source.range.endOffset === next.range.endOffset;
}
