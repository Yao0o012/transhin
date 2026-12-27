import type { BatchLimits } from './batch';
import { restoreCode } from './code';
import { inputKey, isCurrent, readable, readableText, type ReadingUnit } from './document';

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

export function groupKey(group: ReadingUnit[]) {
  return JSON.stringify(group.map(inputKey));
}

export function readingGroup(
  queue: readonly ReadingUnit[],
  order: readonly number[],
  available: (unit: ReadingUnit) => boolean,
  adjacent: (before: ReadingUnit, after: ReadingUnit) => boolean,
  limits: BatchLimits,
) {
  const group = [queue[order[0]!]!];
  if (!available(group[0]!)) return group;
  let length = readableLength(group[0]!);
  while (group.length < Math.min(3, order.length, limits.batchParagraphs) && length < limits.batchCodePoints) {
    const unit = queue[order[group.length]!]!;
    if (!available(unit) || !isCurrent(unit)) break;
    length += readableLength(unit);
    if (length > limits.batchCodePoints) break;
    if (adjacent(group.at(-1)!, unit) && consecutive(group.at(-1)!, unit)) group.push(unit);
    else if (adjacent(unit, group[0]!) && consecutive(unit, group[0]!)) group.unshift(unit);
    else break;
  }
  return group;
}

// Form a whole context group before testing the remaining capacity. When
// reading upwards, the next group precedes this one in document order.
export function readingBatch(
  queue: readonly ReadingUnit[],
  order: readonly number[],
  available: (unit: ReadingUnit) => boolean,
  adjacent: (before: ReadingUnit, after: ReadingUnit) => boolean,
  limits: BatchLimits,
  // Partial cache hits can shorten a group without opening it to new
  // neighbours. A neighbouring group may still share its network request.
  shareContext = adjacent,
  maxGroups = Infinity,
) {
  const first = readingGroup(queue, order, available, shareContext, limits);
  const groups = [first];
  const keys = new Set([groupKey(first)]);
  let size = first.length;
  let length = first.reduce((sum, unit) => sum + readableLength(unit), 0);
  if (!available(first[0]!)) return groups;
  while (groups.length < maxGroups && size < Math.min(order.length, limits.batchParagraphs)
    && length < limits.batchCodePoints) {
    const next = queue[order[size]!]!;
    if (!available(next) || !isCurrent(next)) break;
    const before = groups[0]![0]!;
    const after = groups.at(-1)!.at(-1)!;
    const append = adjacent(after, next) && consecutive(after, next);
    if (!append && !(adjacent(next, before) && consecutive(next, before))) break;
    const group = readingGroup(queue, order.slice(size, size + 3), available, shareContext, limits);
    size += group.length;
    length += group.reduce((sum, unit) => sum + readableLength(unit), 0);
    if (size > limits.batchParagraphs || length > limits.batchCodePoints) break;
    // Let the duplicate receive the original result. It also marks a gap
    // that the batch must not cross to pick up later paragraphs.
    const key = groupKey(group);
    if (keys.has(key)) break;
    keys.add(key);
    if (append) groups.push(group);
    else groups.unshift(group);
  }
  return groups;
}
