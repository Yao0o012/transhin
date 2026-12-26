import { restoreCode } from './code';
import { isCurrent, type ReadingUnit } from './document';

const proseParagraph = 'p:not([role], .comment, [data-comment-id], [itemprop~="comment"])';

// Stay within consecutive, unambiguous prose. Walking the DOM (rather than
// the filtered queue) keeps hidden, excluded and still-changing passages apart.
function nextSource(node: ChildNode | null) {
  for (let next = node; next; next = next.nextSibling) {
    if (next.nodeType === Node.COMMENT_NODE || (next.nodeType === Node.TEXT_NODE && !next.textContent?.trim())) continue;
    if (next instanceof HTMLElement && next.hasAttribute('data-transhin')) continue;
    return next;
  }
}

function nextParagraph({ node, end }: ReadingUnit) {
  if (!node.matches(proseParagraph) || nextSource(end.nextSibling)) return;
  const next = nextSource(node.nextSibling);
  if (next instanceof HTMLElement && next.matches(proseParagraph)) return next;
}

function readableLength({ text, code }: ReadingUnit) {
  const source = restoreCode(text, code);
  return source === undefined ? Infinity : [...source.replace(/\s+/g, ' ').trim()].length;
}

export function readingGroup(
  queue: readonly ReadingUnit[],
  positions: readonly DOMRect[],
  first: number,
  available: (unit: ReadingUnit) => boolean,
) {
  const visible = (index: number) => {
    const { top, bottom, left, right } = positions[index]!;
    return left < innerWidth && right > 0 && top < innerHeight && bottom > 0;
  };
  const group = [queue[first]!];
  if (!visible(first) || !available(group[0]!)) return group;
  let length = readableLength(group[0]!);
  while (group.length < 3 && length < 2000) {
    const next = nextParagraph(group.at(-1)!);
    if (!next) break;
    const index = queue.findIndex(unit => unit.node === next);
    const unit = queue[index];
    if (!unit || !visible(index) || !available(unit)) break;
    // An excluded input or label can also sit inside either paragraph edge.
    if (nextSource(next.firstChild) !== unit.start || !isCurrent(unit)) break;
    length += readableLength(unit);
    if (length > 2000) break;
    group.push(unit);
  }
  return group;
}
