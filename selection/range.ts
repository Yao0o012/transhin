import { prose, protect, protectMarkers } from '../translation/code';
import { blocks, literalElements, readable } from '../translation/document';

function safe(element: Element) {
  if (!(element instanceof HTMLElement) || !readable(element)) return false;
  const style = getComputedStyle(element);
  if (style.fontSize === '0px') return false;
  return !element.matches(literalElements) || style.display.startsWith('inline');
}

export function readSelection() {
  const selection = getSelection();
  if (!selection || selection.rangeCount !== 1 || selection.isCollapsed) return;
  return readRange(selection.getRangeAt(0));
}

// Range.toString() can include hidden text and skips empty controls entirely.
// Inspect intersecting elements even when there is no selected text inside them.
export function readRange(range: Range) {
  const root = range.commonAncestorContainer;
  if (!document.body?.contains(root) || document.designMode === 'on') return;
  const code: string[] = [];
  const nodes: Text[] = [];
  const paragraphs: string[] = [];
  let block: Element | null = null;
  let paragraph = '';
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
    if (node instanceof Element) {
      if (!safe(node)) return false;
      if (node.tagName === 'BR') run += ' ';
      for (const child of node.childNodes) if (!visit(child)) return false;
    } else if (node instanceof Text) {
      const parent = node.parentElement;
      if (!parent || !safe(parent)) return false;
      const value = node.data.slice(node === range.startContainer ? range.startOffset : 0,
        node === range.endContainer ? range.endOffset : undefined);
      if (!value) return true;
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
  return { range: range.cloneRange(), nodes, text, code };
}

export type SelectedText = NonNullable<ReturnType<typeof readRange>>;

export function matches(source: SelectedText, next?: SelectedText) {
  return !!next && next.text === source.text
    && source.nodes.length === next.nodes.length && source.nodes.every((node, i) => node === next.nodes[i])
    && source.code.length === next.code.length && source.code.every((word, i) => word === next.code[i])
    && source.range.startOffset === next.range.startOffset && source.range.endOffset === next.range.endOffset;
}
