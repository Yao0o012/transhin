import { readDocument, type ReadingUnit } from './document';
import { filterUnits } from './language';

type Candidate = { unit: ReadingUnit; due?: number };

function sameText(a: ReadingUnit, b: ReadingUnit) {
  return a.text === b.text && a.code.length === b.code.length
    && a.code.every((literal, index) => literal === b.code[index]);
}

// A completed translation or a streaming selection popup must not rescan the page.
function sourceChanged(record: MutationRecord) {
  const { target, addedNodes, removedNodes } = record;
  const element = target.nodeType === target.ELEMENT_NODE ? target as Element : target.parentElement;
  if (element?.closest('[data-transhin]')) return false;
  if (record.type !== 'childList') return true;
  return [...addedNodes, ...removedNodes].some(node =>
    node.nodeType !== node.ELEMENT_NODE || !(node as Element).hasAttribute('data-transhin'));
}

export function watchReading(
  doc: Document,
  target: string,
  signal: AbortSignal,
  publish: (units: ReadingUnit[], stabilizing: boolean) => void,
) {
  let current: Candidate[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stabilizing = false;
  let checking = 0;

  function update(units: ReadingUnit[] = []) {
    const waiting = checking > 0 || current.some(item => item.due !== undefined);
    if (units.length || waiting !== stabilizing) {
      stabilizing = waiting;
      publish(units, waiting);
    }
  }

  function scan() {
    if (signal.aborted) return;
    const now = performance.now();
    const previous = new Map<HTMLElement, Candidate[]>();
    for (const candidate of current) {
      const node = candidate.unit.node;
      if (!previous.has(node)) previous.set(node, []);
      previous.get(node)!.push(candidate);
    }
    current = readDocument(doc).map(unit => {
      const matches = previous.get(unit.node);
      const index = matches?.findIndex(({ unit: old }) =>
        (unit.start === old.start || unit.end === old.end || !old.end.isConnected) && sameText(unit, old));
      if (!matches || index === undefined || index < 0) return { unit, due: now + 1000 };
      // An equivalent whitespace rewrite can replace the text nodes.
      const candidate = matches.splice(index, 1)[0]!;
      candidate.unit.start = unit.start;
      candidate.unit.end = unit.end;
      return candidate;
    });

    clearTimeout(timer);
    let next = Infinity;
    const ready = new Set<ReadingUnit>();
    for (const candidate of current) {
      if (candidate.due === undefined) continue;
      if (candidate.due > now) next = Math.min(next, candidate.due);
      else {
        candidate.due = undefined;
        ready.add(candidate.unit);
      }
    }
    if (next < Infinity) timer = setTimeout(scan, Math.ceil(next - performance.now()));
    if (ready.size) {
      // Keep surrounding passages for language detection, even if already handled.
      checking++;
      void filterUnits(current.map(item => item.unit), target).then(units => {
        if (signal.aborted) return;
        checking--;
        const live = new Set(current.map(item => item.unit));
        update(units.filter(unit => ready.has(unit) && live.has(unit)));
      });
    }
    update();
  }

  const view = doc.defaultView!;
  // A media query can reveal text without a DOM mutation.
  view.addEventListener('resize', scan, { signal });
  const observer = new view.MutationObserver(records => {
    if (records.some(sourceChanged)) scan();
  });
  observer.observe(doc, { subtree: true, childList: true, characterData: true, attributes: true });
  signal.addEventListener('abort', () => {
    observer.disconnect();
    clearTimeout(timer);
    current = [];
  }, { once: true });
  scan();
}
