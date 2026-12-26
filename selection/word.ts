import { blocks, literalElements, readable } from '../translation/document';

const barrier = '\uFFFC';
const words = new Intl.Segmenter(undefined, { granularity: 'word' });
const sentences = new Intl.Segmenter(undefined, { granularity: 'sentence' });

export function singleWord(text: string) {
  const part = words.segment(text).containing(0);
  return !!part?.isWordLike && part.segment === text && /\p{L}/u.test(text);
}

// Like full-page extraction, isolate wrappers that contain a nested block.
function separatesUnits(element: Element) {
  return element.matches(blocks) || element.querySelector(blocks) !== null;
}

export function wordBlock(start: Text) {
  let block = start.parentElement;
  while (block && block !== start.ownerDocument.body && !separatesUnits(block)) block = block.parentElement;
  return block;
}

export function wordContext(word: string, start: Text, startOffset: number) {
  const block = wordBlock(start);
  if (!block) return;
  let unit = '';
  let position = -1;
  function visit(node: Node) {
    if (node === start) position = unit.length + startOffset;
    if (node.nodeType === node.TEXT_NODE) unit += node.textContent;
    else if (node.nodeType === node.ELEMENT_NODE) {
      const element = node as HTMLElement;
      // Keep a boundary even for an empty control. Never read its contents.
      if ((element !== block && separatesUnits(element)) || element.matches(literalElements)
        || !readable(element) || element.ownerDocument.defaultView?.getComputedStyle?.(element).fontSize === '0px') {
        unit += barrier;
      } else if (element.tagName === 'BR') unit += ' ';
      else for (const child of element.childNodes) visit(child);
    }
  }
  visit(block);
  if (position < 0 || !unit.startsWith(word, position)) return;
  position = unit.slice(0, position).replace(/\s+/g, ' ').length;
  const part = sentences.segment(unit.replace(/\s+/g, ' ')).containing(position);
  if (!part || part.segment.includes(barrier)) return;
  const sentence = part.segment.trim();
  const offset = position - part.index - part.segment.indexOf(sentence);
  // Some locales group a period followed by lowercase text with the next sentence.
  // If the boundaries are ambiguous or the block ends mid-sentence, send no context.
  if (!/^[^\p{Sentence_Terminal}]*\p{Sentence_Terminal}+[\p{Pe}\p{Pf}"']*$/u.test(sentence)) return;
  const occurrence = words.segment(sentence).containing(offset);
  if (occurrence?.index !== offset || occurrence.segment !== word) return;
  return { sentence, offset };
}
