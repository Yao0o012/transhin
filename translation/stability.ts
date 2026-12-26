import { readDocument, sameFormats, type ReadingUnit } from './document';
import { filterUnits } from './language';

type Candidate = { unit: ReadingUnit; position: ReturnType<typeof positionOf>; due?: number; admitted?: boolean };

// Keep fractional millisecond origins from rounding a 1,000 ms delay up to
// 1,001 ms when a neighbouring edit reschedules the same deadline.
const microsecondsPerMs = 1000;
const nowMicros = () => Math.round(performance.now() * microsecondsPerMs);

// A redraw can replace a whole thread, and inserting an earlier comment changes
// sibling indexes. Compare containers up to the first surviving ancestor instead.
export function positionOf({ node, start, end }: ReadingUnit) {
  const path = [];
  for (let element: HTMLElement | null = node; element; element = element.parentElement) {
    path.push({ ref: new WeakRef(element), tag: element.tagName, id: element.id });
  }
  return { path, start: new WeakRef(start), end: new WeakRef(end) };
}

export function samePosition(position: ReturnType<typeof positionOf>, unit: ReadingUnit) {
  if (position.path[0]!.ref.deref() === unit.node) {
    // Text on either side of a nested list belongs to separate passages.
    const end = position.end.deref();
    return position.start.deref() === unit.start || end === unit.end || !end?.isConnected;
  }
  let node: HTMLElement | null = unit.node;
  for (const { ref, tag, id } of position.path) {
    if (ref.deref()?.isConnected) return ref.deref() === node;
    if (!node || node.tagName !== tag || node.id !== id) return false;
    node = node.parentElement;
  }
  return !node;
}

export function sameText(a: ReadingUnit, b: ReadingUnit) {
  return a.text === b.text && a.breaks?.join() === b.breaks?.join() && a.code.length === b.code.length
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
  publish: (units: ReadingUnit[], stabilizing: boolean, expired: ReadingUnit[]) => void,
  checkOutputs?: (changes: MutationRecord[]) => (() => void) | undefined,
) {
  let current: Candidate[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stabilizing = false;
  let checking = 0;

  function update(units: ReadingUnit[] = [], expired: ReadingUnit[] = []) {
    const waiting = checking > 0 || current.some(item => item.due !== undefined);
    if (units.length || expired.length || waiting !== stabilizing) {
      stabilizing = waiting;
      publish(units, waiting, expired);
    }
  }

  function scan() {
    if (signal.aborted) return;
    const now = nowMicros();
    const previous = new Map<HTMLElement | string, Candidate[]>();
    for (const candidate of current) {
      // A detached element can be replaced by a fresh copy in the same scan.
      const node = candidate.unit.node.isConnected ? candidate.unit.node : candidate.unit.text;
      if (!previous.has(node)) previous.set(node, []);
      previous.get(node)!.push(candidate);
    }
    current = readDocument(doc).map(unit => {
      const matches = previous.get(unit.node) ?? previous.get(unit.text);
      const index = matches?.findIndex(item => sameText(unit, item.unit)
        && (!item.admitted || sameFormats(unit, item.unit)) && samePosition(item.position, unit));
      if (!matches || index === undefined || index < 0) {
        return { unit, position: positionOf(unit), due: now + 1000 * microsecondsPerMs };
      }
      const candidate = matches.splice(index, 1)[0]!;
      // Reflow during the initial wait keeps the text clock but updates the
      // pending semantics. Already admitted versions must match exactly.
      candidate.unit.formats = unit.formats;
      // Preserve the request ID while replacing every DOM reference together.
      if (candidate.unit.node !== unit.node || candidate.unit.start !== unit.start || candidate.unit.end !== unit.end) {
        candidate.unit.node = unit.node;
        candidate.unit.start = unit.start;
        candidate.unit.end = unit.end;
        candidate.position = positionOf(unit);
      }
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
    if (next < Infinity) timer = setTimeout(scan, Math.ceil((next - nowMicros()) / microsecondsPerMs));
    if (ready.size) {
      // Keep surrounding passages for language detection, even if already handled.
      checking++;
      void filterUnits(current.map(item => item.unit), target).then(units => {
        if (signal.aborted) return;
        checking--;
        const eligible = new Set(units);
        const admitted: ReadingUnit[] = [];
        for (const item of current) {
          if (!ready.has(item.unit) || !eligible.has(item.unit)) continue;
          item.admitted = true;
          admitted.push(item.unit);
        }
        update(admitted);
      });
    }
    const expired: ReadingUnit[] = [];
    for (const unmatched of previous.values()) {
      for (const item of unmatched) if (item.admitted) expired.push(item.unit);
    }
    update([], expired);
  }

  const view = doc.defaultView!;
  // Media queries, :target, :checked and the end of a reveal effect need not
  // mutate any attributes. Reconcile the same candidates without reading controls.
  view.addEventListener('resize', scan, { signal });
  view.addEventListener('hashchange', scan, { signal });
  doc.addEventListener('change', scan, { capture: true, signal });
  doc.addEventListener('animationend', scan, { capture: true, signal });
  doc.addEventListener('transitionend', event => {
    // Immediately after the style mutation a collapsing box can still have
    // its old dimensions. Check the final size, including min/max constraints.
    const property = event.propertyName.replace(/^(min|max)-/, '');
    if (['height', 'width', 'block-size', 'inline-size', 'opacity', 'visibility',
      'display', 'clip-path', 'transform', 'scale'].includes(property)) scan();
  }, { capture: true, signal });
  const observer = new view.MutationObserver(records => {
    // Compare copies before the scan retires their originals. Reattach
    // remaining translations only after the scan updates their anchors.
    const repair = checkOutputs?.(records);
    if (records.some(sourceChanged)) scan();
    repair?.();
  });
  observer.observe(doc, { subtree: true, childList: true, characterData: true, attributes: true });
  signal.addEventListener('abort', () => {
    observer.disconnect();
    clearTimeout(timer);
    current = [];
  }, { once: true });
  scan();
}
