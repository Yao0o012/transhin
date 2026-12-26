import type { ReadingUnit } from './document';

// Keep compact checksums for retired versions, never their translated text or
// detached nodes. A checksum is only compared within this task and DOM shape.
function checksum(text: string) {
  let value = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) value = Math.imul(value ^ text.charCodeAt(i), 0x01000193);
  return [text.length, value];
}

function signature(node: Element) {
  // A translation has one text node. A retry hint can also have a plain button.
  // Never treat an arbitrary subtree or a site control as a copy.
  const button = node.lastElementChild;
  if (node.firstChild?.nodeType !== Node.TEXT_NODE || node.childNodes.length !== (button ? 2 : 1)) return;
  if (button && (!(button instanceof HTMLButtonElement) || button.childNodes.length !== 1
    || button.firstChild?.nodeType !== Node.TEXT_NODE)) return;
  return JSON.stringify([
    (node.cloneNode(false) as Element).outerHTML, checksum(node.firstChild.textContent!),
    button && (button.cloneNode(false) as Element).outerHTML, button?.textContent,
  ]);
}

export class PageOutputs {
  private owner = crypto.getRandomValues(new Uint32Array(2)).join('-');
  private selector = `span[data-transhin][data-transhin-owner="${this.owner}"]`;
  private originals = new WeakMap<Element, string>();
  private edited = new WeakSet<Element>();
  private children = new WeakSet<ChildNode>();
  private signatures = new Set<string>();
  private translations = new Set<HTMLElement>();
  private hints = new Map<ReadingUnit, HTMLElement>();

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

  rememberChildren(node: HTMLElement) {
    for (const child of node.childNodes) {
      this.children.add(child);
      for (const nested of child.childNodes) this.children.add(nested);
    }
    const copy = signature(node);
    if (copy) {
      this.originals.set(node, copy);
      this.signatures.add(copy);
    }
  }

  // Unwrap only our own nodes. A control moved here by the site must keep
  // its identity, live value and listeners, including after observation stops.
  remove(node: HTMLElement, keepExcluded = false) {
    this.translations.delete(node);
    for (const child of [...node.childNodes]) {
      if (!this.children.has(child)) continue;
      child.replaceWith(...[...child.childNodes].filter(nested => !this.children.has(nested)));
    }
    // A site may put new content in the generated shell. Avoid interpreting it
    // as fresh source text during a repair. Unwrap it once observation ends.
    if (!keepExcluded || !node.hasChildNodes()) node.replaceWith(...node.childNodes);
  }

  overwritten(node: HTMLElement) {
    return this.edited.delete(node) && signature(node) !== this.originals.get(node);
  }

  removeHint(unit: ReadingUnit) {
    const hint = this.hints.get(unit);
    if (hint) this.remove(hint);
    this.hints.delete(unit);
  }

  clearHints() {
    for (const unit of this.hints.keys()) this.removeHint(unit);
  }

  private removeCopy(node: Element) {
    if (this.originals.has(node)) return;
    const copy = signature(node);
    if (copy && this.signatures.has(copy)) node.remove();
  }

  // Check clones before source reconciliation. Only repair the anchors afterwards.
  inspect(changes: MutationRecord[]) {
    let checkAnchors = false;
    for (const change of changes) {
      const parent = change.target instanceof HTMLElement ? change.target : change.target.parentElement;
      if (parent && this.translations.has(parent)) {
        this.edited.add(parent);
        checkAnchors = true;
      }
      if (change.removedNodes.length) checkAnchors = true;
      for (const node of change.addedNodes) {
        if (node instanceof Element && this.originals.has(node)) continue;
        checkAnchors = true;
        if (!(node instanceof Element)) continue;
        if (node.matches(this.selector)) this.removeCopy(node);
        for (const clone of node.querySelectorAll(this.selector)) this.removeCopy(clone);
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
    this.signatures.clear();
  }
}
