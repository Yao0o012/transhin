import { restoreCode } from './code';
import { isCurrent, readable, readableText, type ReadingUnit } from './document';

const proseParagraph = 'p:not([role], .comment, [data-comment-id], [itemprop~="comment"])';

// Stay within consecutive, unambiguous prose. Walking the DOM (rather than
// the filtered queue) keeps hidden, excluded and still-changing passages apart.
function nextSource(node: ChildNode | null, step: 'nextSibling' | 'previousSibling' = 'nextSibling') {
  for (let next = node; next; next = next[step]) {
    if (next.nodeType === Node.COMMENT_NODE || (next.nodeType === Node.TEXT_NODE && !next.textContent?.trim())) continue;
    if (next instanceof HTMLElement && next.hasAttribute('data-transhin')) continue;
    return next;
  }
}

// An inline wrapper may begin or end with a hidden label or control.
function readableEdge(node: ChildNode, side: 'firstChild' | 'lastChild') {
  if (node.nodeType === Node.TEXT_NODE) return true;
  let edge: ChildNode | undefined = node;
  while (edge instanceof HTMLElement) {
    edge = nextSource(edge[side], side === 'firstChild' ? 'nextSibling' : 'previousSibling');
  }
  return edge?.nodeType === Node.TEXT_NODE && !!edge.parentElement && readable(edge.parentElement) && readableText(edge);
}

function consecutive(before: ReadingUnit, after: ReadingUnit) {
  return after.separatedFrom !== before.id
    && before.node.matches(proseParagraph) && after.node.matches(proseParagraph)
    && nextSource(before.node.nextSibling) === after.node
    && !nextSource(before.end.nextSibling) && nextSource(after.node.firstChild) === after.start
    && readableEdge(before.end, 'lastChild') && readableEdge(after.start, 'firstChild');
}

function readableLength({ text, code }: ReadingUnit) {
  const source = restoreCode(text, code);
  return source === undefined ? Infinity : [...source.replace(/\s+/g, ' ').trim()].length;
}

export function readingGroup(
  queue: readonly ReadingUnit[],
  order: readonly number[],
  available: (unit: ReadingUnit) => boolean,
  adjacent: (before: ReadingUnit, after: ReadingUnit) => boolean,
) {
  const group = [queue[order[0]!]!];
  if (!available(group[0]!)) return group;
  let length = readableLength(group[0]!);
  while (group.length < Math.min(3, order.length) && length < 2000) {
    const unit = queue[order[group.length]!]!;
    if (!available(unit) || !isCurrent(unit)) break;
    length += readableLength(unit);
    if (length > 2000) break;
    if (adjacent(group.at(-1)!, unit) && consecutive(group.at(-1)!, unit)) group.push(unit);
    else if (adjacent(unit, group[0]!) && consecutive(unit, group[0]!)) group.unshift(unit);
    else break;
  }
  return group;
}
