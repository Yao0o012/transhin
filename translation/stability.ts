import { inputKey, readDocument, readableInputs, sameFormats, type ReadingUnit } from './document';
import { filterUnits } from './language';
import { sameLinks } from './formats';

type StabilityWindow = { timer: ReturnType<typeof setTimeout>; elapsed: boolean };
type Candidate = { unit: ReadingUnit; position: ReturnType<typeof positionOf>; settling?: StabilityWindow; admitted?: boolean };

// A redraw can replace a whole thread, and inserting an earlier comment changes
// sibling indexes. Compare containers up to the first surviving ancestor instead.
export function positionOf({ node, start, end, siblings }: ReadingUnit) {
  const path = [];
  for (let element: HTMLElement | null = node; element; element = element.parentElement) {
    path.push({ ref: new WeakRef(element), tag: element.tagName, id: element.id });
  }
  const previous = node.previousElementSibling;
  return { path, start: new WeakRef(start), end: new WeakRef(end), siblings, previous: previous && new WeakRef(previous) };
}

export function samePosition(position: ReturnType<typeof positionOf>, unit: ReadingUnit) {
  if (position.path[0]!.ref.deref() === unit.node) {
    // A site can move the same live paragraph into a different discussion.
    if (position.path[1]?.ref.deref() !== unit.node.parentElement) return false;
    // A live paragraph can cross a heading without changing parent. Only
    // check its predecessor on reinsertion so editing a neighbour is safe.
    if (unit.reinserted && (position.previous?.deref() ?? null) !== unit.node.previousElementSibling) return false;
    // Text on either side of a nested list belongs to separate passages.
    const end = position.end.deref();
    return position.start.deref() === unit.start || end === unit.end || !end?.isConnected;
  }
  // A surviving parent alone cannot identify a detached anonymous paragraph.
  // Align unchanged runs by their original position, even through blank redraws.
  const before = position.siblings;
  const after = unit.siblings;
  if (unit.replaces) {
    // A replacement rewritten before it settles still belongs only to the
    // replaced position, never a removed neighbour with the same new text.
    const replaced = unit.replaces.deref();
    if (!replaced || replaced !== position.path[0]!.ref.deref()) return false;
  } else if (before && after) {
    const [run, container] = before.text.length < after.text.length ? [before, after] : [after, before];
    const offset = container.text.indexOf(run.text);
    if (offset < 0 || offset + run.offset !== container.offset || container.text.lastIndexOf(run.text) !== offset) return false;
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

// A replacement records its position at mutation time, before later edits
// to neighbouring paragraphs. Follow successive replacements in order, but
// forget this position if the site detaches the copy to move it elsewhere.
function replacementOrigins(changes: MutationRecord[]) {
  const origins = new Map<Node, Node>();
  for (const { addedNodes, removedNodes } of changes) {
    if (addedNodes.length === 1 && removedNodes.length === 1) {
      const removed = removedNodes[0]!;
      origins.set(addedNodes[0]!, origins.get(removed) ?? removed);
    }
    for (const removed of removedNodes) origins.delete(removed);
  }
  return origins;
}

export function watchReading(
  doc: Document,
  target: string,
  signal: AbortSignal,
  publish: (units: ReadingUnit[], stabilizing: boolean, expired: ReadingUnit[]) => void,
  checkOutputs?: (changes: MutationRecord[]) => (() => void) | undefined,
  refreshLinks?: (unit: ReadingUnit) => void,
) {
  let current: Candidate[] = [];
  let stabilizing = false;
  let checking = 0;
  const visibility = new Map<HTMLElement, string>();
  function watchContainer(node: HTMLElement) {
    if (!visibility.has(node)) visibility.set(node, readableInputs(node));
  }

  function update(units: ReadingUnit[] = [], expired: ReadingUnit[] = []) {
    const waiting = checking > 0 || current.some(item => item.settling);
    if (units.length || expired.length || waiting !== stabilizing) {
      stabilizing = waiting;
      publish(units, waiting, expired);
    }
  }

  // Units first seen together share a timer. Editing a neighbour must not
  // reschedule it from rounded performance.now() samples (which can drift).
  function waitForStability() {
    const settling: StabilityWindow = {
      elapsed: false,
      timer: setTimeout(() => {
        settling.elapsed = true;
        scan();
      }, 1000),
    };
    return settling;
  }

  function scan() {
    reconcile([]);
  }

  function reconcile(changes: MutationRecord[]) {
    if (signal.aborted) return;
    const replacements = replacementOrigins(changes);
    const inserted = new Set(changes.flatMap(change => [...change.addedNodes]));
    let settling: StabilityWindow | undefined;
    const prior = current;
    const previous = new Map<HTMLElement | string, Candidate[]>();
    for (const candidate of current) {
      // A detached element can be replaced by a fresh copy in the same scan.
      if (!candidate.unit.node.isConnected) visibility.delete(candidate.unit.node);
      const node = candidate.unit.node.isConnected ? candidate.unit.node : candidate.unit.text;
      if (!previous.has(node)) previous.set(node, []);
      previous.get(node)!.push(candidate);
    }
    const fresh = readDocument(doc);
    // Use only the filtered reading units, never raw container text,
    // attributes or link targets. JSON escapes newlines in literal content.
    for (const [parent, siblings] of Map.groupBy(fresh, item => item.node.parentElement)) {
      if (!parent) continue;
      const keys = siblings.map(inputKey);
      const text = keys.join('\n');
      let offset = 0;
      siblings.forEach((item, index) => {
        if (!item.node.id) item.siblings = { text, offset };
        offset += keys[index]!.length + 1;
      });
    }
    current = fresh.map(unit => {
      if (inserted.has(unit.node)) unit.reinserted = true;
      const replaced = replacements.get(unit.node);
      if (replaced) unit.replaces = new WeakRef(replaced);
      const matches = previous.get(unit.node) ?? previous.get(unit.text);
      const index = matches?.findIndex(item => {
        if (!sameText(unit, item.unit) || !samePosition(item.position, unit)) return false;
        if (!item.admitted || sameFormats(unit, item.unit)) return true;
        // A site can wrap already translated plain text in links. Keep the
        // original plain result at this position without inventing link ranges.
        return item.unit.node === unit.node && !item.unit.formats && unit.formats?.every(f => f.kind === 'a');
      });
      if (!matches || index === undefined || index < 0) {
        settling ??= waitForStability();
        return { unit, position: positionOf(unit), settling };
      }
      const candidate = matches.splice(index, 1)[0]!;
      // Reflow during the initial wait keeps the text clock but updates the pending semantics.
      candidate.unit.formats = unit.formats;
      candidate.position.siblings = candidate.unit.siblings = unit.siblings;
      const linksChanged = !sameLinks(candidate.unit.links, unit.links);
      if (linksChanged) candidate.unit.links = unit.links;
      else {
        // Equivalent source replacements need a fresh activation guard, not a
        // DOM write that could prompt the site to replace the source again.
        for (const [id, link] of candidate.unit.links ?? []) link.source = unit.links!.get(id)!.source;
      }
      // Preserve the request ID while replacing every DOM reference together.
      if (candidate.unit.node !== unit.node || candidate.unit.start !== unit.start || candidate.unit.end !== unit.end) {
        candidate.unit.node = unit.node;
        candidate.unit.start = unit.start;
        candidate.unit.end = unit.end;
        candidate.position = positionOf(unit);
      }
      if (candidate.admitted) watchContainer(unit.node);
      if (linksChanged) refreshLinks?.(candidate.unit);
      return candidate;
    });

    const ready = new Set<ReadingUnit>();
    const waiting = new Set<StabilityWindow>();
    for (const candidate of current) {
      if (!candidate.settling) continue;
      if (!candidate.settling.elapsed) waiting.add(candidate.settling);
      else {
        candidate.settling = undefined;
        ready.add(candidate.unit);
      }
    }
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
          watchContainer(item.unit.node);
          admitted.push(item.unit);
        }
        update(admitted);
      });
    }
    const expired: ReadingUnit[] = [];
    for (const unmatched of previous.values()) {
      for (const item of unmatched) {
        if (item.settling && !waiting.has(item.settling)) clearTimeout(item.settling.timer);
        if (item.admitted) expired.push(item.unit);
      }
    }
    if (expired.length) {
      // Removing a middle paragraph also removes its DOM boundary. Preserve
      // that gap for the surviving versions, without retaining detached nodes.
      const removed = new Set(expired);
      let previous: ReadingUnit | undefined;
      let gap = false;
      for (const { unit } of prior) {
        if (removed.has(unit)) {
          gap = true;
          continue;
        }
        if (gap && previous) unit.separatedFrom = previous.id;
        previous = unit;
        gap = false;
      }
    }
    update([], expired);
  }

  const view = doc.defaultView!;
  // CSSOM insertRule/deleteRule can hide or reveal a paragraph without a
  // mutation or even a resize. Probe a bounded slice of admitted containers,
  // including hidden ones, and only rescan the document on a transition.
  let cursor = visibility.entries();
  const visibilityTimer = view.setInterval(() => {
    if (doc.hidden) return;
    let changed = false;
    for (let i = 0; i < 64; i++) {
      const next = cursor.next();
      if (next.done) {
        cursor = visibility.entries();
        break;
      }
      const [node, before] = next.value;
      if (!node.isConnected) {
        visibility.delete(node);
        continue;
      }
      const now = readableInputs(node);
      if (now === before) continue;
      visibility.set(node, now);
      changed = true;
    }
    if (changed) scan();
  }, 250);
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
    if (records.some(sourceChanged)) reconcile(records);
    repair?.();
  });
  observer.observe(doc, { subtree: true, childList: true, characterData: true, attributes: true });
  signal.addEventListener('abort', () => {
    observer.disconnect();
    view.clearInterval(visibilityTimer);
    visibility.clear();
    for (const item of current) if (item.settling) clearTimeout(item.settling.timer);
    current = [];
  }, { once: true });
  scan();
  return scan;
}
