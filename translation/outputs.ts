import { updateLinks } from './formats';
import type { ReadingUnit } from './document';

// Keep compact checksums for retired versions, never their translated text or
// detached nodes. A checksum is only compared within this task and DOM shape.
function checksum(text: string) {
  let value = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) value = Math.imul(value ^ text.charCodeAt(i), 0x01000193);
  return [text.length, value];
}

type Shape = { fingerprint: string; withoutHref?: string; children: Shape[] };

function fingerprint(node: ChildNode, omitHref = false) {
  if (node instanceof Text) return JSON.stringify(checksum(node.data));
  if (!(node instanceof HTMLElement)) return '';
  const attributes = [...node.attributes].filter(attr => !omitHref || attr.name !== 'href').map(({ name, value }) => [name, checksum(value)]);
  return JSON.stringify([node.localName, attributes]);
}

// A copied discussion can have additional site children even inside an
// emphasis or link. Recognize only the original nodes, in their original order.
// The task marker alone is never sufficient evidence for removing a subtree.
function matchCopy(node: ChildNode, shape: Shape, exact = false): ChildNode[] | undefined {
  if (exact && node.childNodes.length !== shape.children.length) return;
  // A clone loses the activation guard. A stale href alone must not keep
  // the clone clickable. Live originals still require an exact match.
  if (fingerprint(node) !== shape.fingerprint
    && (exact || !shape.withoutHref || fingerprint(node, true) !== shape.withoutHref)) return;
  const earliest: ChildNode[][] = [];
  for (const child of node.childNodes) {
    const expected = shape.children[earliest.length];
    if (!expected) break;
    const nested = matchCopy(child, expected, exact);
    if (nested) earliest.push(nested);
  }
  if (earliest.length !== shape.children.length) return;
  // Remove only unambiguous matches. If scanning from the opposite end
  // gives a different answer, either label might be the site's live node.
  const matched = [node];
  let cursor = node.childNodes.length;
  for (let i = earliest.length - 1; i >= 0; i--) {
    const first = earliest[i]!;
    while (cursor > 0) {
      const last = node.childNodes[--cursor]!;
      if (last === first[0]) {
        matched.push(...first);
        break;
      }
      if (matchCopy(last, shape.children[i]!, exact)) break;
    }
  }
  return matched;
}

// Selection remains available after cancellation stops the DOM observer.
// Remember generated nodes by identity without keeping detached content alive.
const fragments = new WeakMap<Node, string>();

export function generatedFragment(node: Node) {
  return fragments.has(node);
}

export class PageOutputs {
  private owner = crypto.getRandomValues(new Uint32Array(2)).join('-');
  private selector = `span[data-transhin][data-transhin-owner="${this.owner}"]`;
  private originals = new WeakMap<Element, Shape>();
  private edited = new WeakSet<Element>();
  private movedBySite = new WeakSet<Node>();
  private signatures = new Map<string, Shape>();
  private translations = new Set<HTMLElement>();
  private hints = new Map<ReadingUnit, HTMLElement>();
  private linkUpdates = new Map<HTMLElement, number>();
  private resetUpdates?: number;

  get completed() {
    return this.translations.size;
  }

  hintFor(unit: ReadingUnit) {
    return this.hints.get(unit);
  }

  track(node: HTMLElement, retryFor?: ReadingUnit) {
    if (retryFor) this.hints.set(retryFor, node);
    else this.translations.add(node);
    node.dataset.transhinOwner = this.owner;
    this.rememberChildren(node);
  }

  refreshLinks(node: HTMLElement, links: ReadingUnit['links'], limit: number) {
    // Mutation observers can also respond to href changes in the same turn.
    // Break that feedback by demoting the link, without removing the text.
    const updates = this.linkUpdates.get(node) ?? 0;
    if (updates > limit) return true;
    if (!this.linkUpdates.size) this.resetUpdates = window.setTimeout(() => this.linkUpdates.clear(), 0);
    this.linkUpdates.set(node, updates + 1);
    const refreshed = updateLinks(node, updates === limit ? undefined : links);
    this.rememberChildren(node);
    return refreshed;
  }

  rememberChildren(node: HTMLElement) {
    // On an update (e.g. Retry), the site may have moved its own children
    // inside the hint. Never adopt them as part of a generated signature.
    const updating = this.originals.has(node);
    const children = (parent: ChildNode): Shape[] => [...parent.childNodes]
      .filter(child => !updating || fragments.get(child) === this.owner)
      .map(child => {
        fragments.set(child, this.owner);
        const withoutHref = child instanceof HTMLAnchorElement ? fingerprint(child, true) : undefined;
        return { fingerprint: fingerprint(child), withoutHref, children: children(child) };
      });
    const id = String(this.signatures.size);
    node.dataset.transhinCopy = id;
    const shape = { fingerprint: fingerprint(node), children: children(node) };
    this.originals.set(node, shape);
    this.signatures.set(id, shape);
  }

  // Unwrap only our own nodes. A control moved here by the site must keep
  // its identity, live value and listeners, including after observation stops.
  private unwrap(child: ChildNode) {
    if (fragments.get(child) !== this.owner) return;
    for (const nested of [...child.childNodes]) this.unwrap(nested);
    child.replaceWith(...child.childNodes);
  }

  remove(node: HTMLElement, keepExcluded = false) {
    this.translations.delete(node);
    for (const child of [...node.childNodes]) this.unwrap(child);
    // A site may put new content in the generated shell. Avoid interpreting it
    // as fresh source text during a repair. Unwrap it once observation ends.
    if (!keepExcluded || !node.hasChildNodes()) node.replaceWith(...node.childNodes);
  }

  private adoptCopy(node: HTMLElement, matched: ChildNode[]) {
    // An exact replacement may be a live site element, not a cloned
    // translation. Never claim that element or any of its descendants.
    for (const child of matched) {
      if (child === node) continue;
      if (this.movedBySite.has(child) || this.movedBySite.has(child.parentNode!)) {
        this.movedBySite.add(child);
      } else fragments.set(child, this.owner);
    }
  }

  overwritten(node: HTMLElement) {
    if (!this.edited.delete(node)) return false;
    // On the live original an *extra* child belongs to the site, even when
    // it looks just like an adjacent generated node. Never adopt it.
    const matched = matchCopy(node, this.originals.get(node)!, true);
    if (!matched) return true;
    if (matched.every(child => child === node || fragments.get(child) === this.owner)) return false;
    // Replacing an anchor with identical markup loses its activation guard.
    this.adoptCopy(node, matched);
    return true;
  }

  removeHint(unit: ReadingUnit) {
    const hint = this.hints.get(unit);
    if (hint) this.remove(hint);
    this.hints.delete(unit);
  }

  stopWatching() {
    clearTimeout(this.resetUpdates);
    this.linkUpdates.clear();
    for (const unit of this.hints.keys()) this.removeHint(unit);
  }

  private removeCopy(node: HTMLElement, keepExcluded = false) {
    if (this.originals.has(node)) return;
    const shape = this.signatures.get(node.dataset.transhinCopy!);
    const matched = shape && matchCopy(node, shape);
    if (!matched) return;
    this.adoptCopy(node, matched);
    this.originals.set(node, shape);
    this.remove(node, keepExcluded);
  }

  // A site can lift just an inline or text node out of the marked shell.
  // Check identities before the next prose scan, and once more on restore.
  private removeFragments(root: Node, restoring = false) {
    const iterator = document.createNodeIterator(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    const moved: ChildNode[] = [];
    for (let node = iterator.nextNode(); node; node = iterator.nextNode()) {
      if (fragments.get(node) !== this.owner) continue;
      const parent = node.parentElement;
      if (!restoring && (node instanceof HTMLButtonElement
        || (parent && (fragments.get(parent) === this.owner || this.originals.has(parent))))) continue;
      moved.push(node as ChildNode);
    }
    for (const child of moved) this.unwrap(child);
  }

  // Check clones before source reconciliation. Only repair the anchors afterwards.
  inspect(changes: MutationRecord[]) {
    // Record moves before inspecting their destinations, regardless of the
    // order in which the observer reports source and destination changes.
    for (const change of changes) {
      for (const child of change.removedNodes) {
        if (!fragments.has(child) && !(child instanceof Element && this.originals.has(child))) {
          this.movedBySite.add(child);
        }
      }
    }
    let checkAnchors = false;
    for (const change of changes) {
      const parent = change.target instanceof HTMLElement ? change.target : change.target.parentElement;
      const output = parent?.closest<HTMLElement>(this.selector);
      if (output && this.translations.has(output)) {
        this.edited.add(output);
        checkAnchors = true;
      }
      if (change.removedNodes.length) checkAnchors = true;
      for (const node of change.addedNodes) {
        if (node instanceof Element && this.originals.has(node)) continue;
        checkAnchors = true;
        this.removeFragments(node);
        if (!(node instanceof Element)) continue;
        if (node instanceof HTMLElement && node.matches(this.selector)) this.removeCopy(node, true);
        for (const clone of node.querySelectorAll<HTMLElement>(this.selector)) this.removeCopy(clone, true);
      }
    }
    return checkAnchors;
  }

  restore() {
    for (const node of this.translations) this.remove(node);
    // A site can clone translated paragraphs after cancellation stops observation.
    for (const clone of document.querySelectorAll<HTMLElement>(this.selector)) {
      if (this.originals.has(clone)) this.remove(clone);
      else this.removeCopy(clone);
    }
    this.removeFragments(document, true);
    this.signatures.clear();
  }
}
