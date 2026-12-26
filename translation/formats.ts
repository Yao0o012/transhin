import { codeMarkers, escapedBracket, sameMarkers } from './code';

const kinds = ['strong', 'b', 'em', 'i', 'del', 's', 'code', 'samp', 'kbd', 'time', 'a'] as const;
type Kind = typeof kinds[number];
export type InlineFormat = { id: string; kind: Kind; start: number; end: number };
export type LinkTarget = { href: string; target: string; source: WeakRef<HTMLAnchorElement> };

// The browser resolves relative URLs against the document's effective base.
// Only the format and its text offsets leave this document.
export function linkTarget(source: HTMLAnchorElement): LinkTarget | undefined {
  const raw = source.getAttribute('href')?.trim();
  if (!source.isConnected || source.parentElement?.closest('a')
    || !raw || raw === '#' || source.hasAttribute('download')
    || !/^https?:$/.test(source.protocol) || source.username || source.password) return;
  return { source: new WeakRef(source), href: source.href, target: source.target.toLowerCase() === '_blank' ? '_blank' : '_self' };
}

export function sameLinks(before?: Map<string, LinkTarget>, after?: Map<string, LinkTarget>) {
  if (before?.size !== after?.size) return false;
  for (const [id, link] of before ?? []) {
    const current = after?.get(id);
    if (!current || current.href !== link.href || current.target !== link.target) return false;
  }
  return true;
}

type LinkBindings = Map<string, (target?: LinkTarget) => void>;
const bindings = new WeakMap<HTMLElement, LinkBindings>();

// Refresh the original per-format bindings without replacing the result.
// A newly safe link may need a new node if it started as plain text.
export function updateLinks(output: HTMLElement, links?: Map<string, LinkTarget>) {
  const current = bindings.get(output);
  for (const [id, update] of current ?? []) update(links?.get(id));
  return !links || [...links.keys()].every(id => current?.has(id));
}

function bindLink(node: HTMLElement, id: string, link: LinkTarget | undefined, output: HTMLElement) {
  function apply({ href, target }: LinkTarget) {
    if (node.getAttribute('href') !== href) node.setAttribute('href', href);
    if (node.getAttribute('target') !== target) node.setAttribute('target', target);
    if (node.getAttribute('rel') !== 'noopener noreferrer') node.setAttribute('rel', 'noopener noreferrer');
  }
  const current = bindings.get(output) ?? new Map();
  current.set(id, (target?: LinkTarget) => {
    link = target;
    if (target) apply(target);
    else node.removeAttribute('href');
  });
  bindings.set(output, current);
  if (link) apply(link);
  // Click covers both primary pointer and Enter. Recheck even if the
  // observer has not run yet or the reader cancelled the translation task.
  function verify(event: Event) {
    const anchor = link?.source.deref();
    const target = anchor && output.parentElement?.contains(anchor) && linkTarget(anchor);
    if (target) apply(target);
    else {
      event.preventDefault();
      node.removeAttribute('href');
    }
  }
  for (const type of ['click', 'auxclick', 'contextmenu', 'dragstart']) node.addEventListener(type, verify);
}

export function inlineKind(element: Element): Kind | undefined {
  const name = element.localName;
  return kinds.find(kind => kind === name) ?? (element.matches('[role~="code" i]') ? 'code' : undefined);
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export function sourceFormats(text: string, formats: InlineFormat[]) {
  if (!formats.length) return;
  const segments = graphemes.segment(text);
  const boundary = (offset: number) => offset === text.length || segments.containing(offset)?.index === offset;
  if (formats.every(({ start, end }) => boundary(start) && boundary(end))) return formats;
}

// Source order breaks ties when two nested elements cover identical text.
function readingOrder(formats: InlineFormat[]) {
  return formats.toSorted((a, b) => a.start - b.start || b.end - a.end);
}

function parents(formats: InlineFormat[]) {
  const stack: InlineFormat[] = [];
  const result = new Map<string, string | undefined>();
  for (const format of readingOrder(formats)) {
    while (stack.length && stack.at(-1)!.end <= format.start) stack.pop();
    const parent = stack.at(-1);
    if (parent && format.end > parent.end) return;
    if (format.kind === 'a' && stack.some(ancestor => ancestor.kind === 'a')) return;
    result.set(format.id, parent?.id);
    stack.push(format);
  }
  return result;
}

export function translatedFormats(
  source: { text: string; formats?: InlineFormat[] },
  text: string,
  ranges: unknown,
) {
  const { formats } = source;
  if (!formats?.length || !Array.isArray(ranges) || ranges.length !== formats.length) return;
  const byId = new Map(ranges.map(range => [range?.id, range]));
  const boundaries = new Set([text.length]);
  for (const { index } of graphemes.segment(text)) boundaries.add(index);
  for (const { index, 0: marker } of text.matchAll(codeMarkers)) {
    for (let i = 1; i < marker.length; i++) boundaries.delete(index + i);
  }
  const result: InlineFormat[] = [];
  for (const expected of formats) {
    const { id, kind } = expected;
    const range = byId.get(id);
    if (!range || !kinds.includes(kind)
      || Object.keys(range).some(key => !['id', 'start', 'end', 'kind'].includes(key))
      || ('kind' in range && range.kind !== kind)) return;
    const { start, end } = range;
    if (!boundaries.has(start) || !boundaries.has(end) || start >= end) return;
    // The complete response has already passed marker validation. Local
    // bracket escapes added by glossary expansion aren't protected words.
    const original = source.text.slice(expected.start, expected.end);
    const label = text.slice(start, end);
    if (!sameMarkers(original, label.replaceAll(escapedBracket, ' '))) return;
    if (kind === 'a') {
      // A model-invented URL or markup must not masquerade as the local destination.
      if (label !== original
        && /\/\/|(?:https?|javascript|mailto|data):|<\/?[a-z]|\]\s*\(/i.test(label)) return;
    }
    if (['code', 'kbd', 'samp', 'time'].includes(kind) && label !== original) return;
    result.push({ id, kind, start, end });
  }
  const before = parents(formats);
  const after = parents(result);
  if (before && after && result.every(({ id }) => before.get(id) === after.get(id))) return result;
}

// Offsets refer to the final text. Never interpret marker-like literals a second time.
export function appendFormatted(output: HTMLElement, text: string, formats: InlineFormat[],
  links?: Map<string, LinkTarget>) {
  const stack = [{ node: output, end: text.length }];
  let cursor = 0;
  const append = (to: number) => {
    if (cursor < to) stack.at(-1)!.node.append(text.slice(cursor, to));
    cursor = to;
  };
  for (const { id, kind, start, end } of readingOrder(formats)) {
    while (stack.length > 1 && stack.at(-1)!.end <= start) {
      append(stack.at(-1)!.end);
      stack.pop();
    }
    append(start);
    const node = output.ownerDocument.createElement(kind);
    if (kind === 'a') {
      const link = links?.get(id);
      if (!link) continue;
      bindLink(node, id, link, output);
    }
    stack.at(-1)!.node.append(node);
    stack.push({ node, end });
  }
  while (stack.length) {
    append(stack.at(-1)!.end);
    stack.pop();
  }
}
