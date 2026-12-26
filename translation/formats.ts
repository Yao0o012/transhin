import { codeMarkers } from './code';

const kinds = ['strong', 'b', 'em', 'i', 'del', 's', 'code', 'samp', 'kbd', 'time'] as const;
type Kind = typeof kinds[number];
export type InlineFormat = { id: string; kind: Kind; start: number; end: number };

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
    if (['code', 'kbd', 'samp', 'time'].includes(kind)
      && text.slice(start, end) !== source.text.slice(expected.start, expected.end)) return;
    result.push({ id, kind, start, end });
  }
  const before = parents(formats);
  const after = parents(result);
  if (before && after && result.every(({ id }) => before.get(id) === after.get(id))) return result;
}

// Offsets refer to protected text, so expand each complete literal only
// inside the text run that owns it. The whole paragraph was checked first.
export function appendFormatted(output: HTMLElement, text: string, code: string[], formats: InlineFormat[]) {
  const stack = [{ node: output, end: text.length }];
  let cursor = 0;
  const append = (to: number) => {
    if (cursor < to) {
      const slice = text.slice(cursor, to).replace(codeMarkers, marker =>
        marker === '[[CODE_ESC]]' ? '[' : code[Number(marker.slice(7, -2))]!);
      stack.at(-1)!.node.append(slice);
    }
    cursor = to;
  };
  for (const { kind, start, end } of readingOrder(formats)) {
    while (stack.length > 1 && stack.at(-1)!.end <= start) {
      append(stack.at(-1)!.end);
      stack.pop();
    }
    append(start);
    const node = output.ownerDocument.createElement(kind);
    stack.at(-1)!.node.append(node);
    stack.push({ node, end });
  }
  while (stack.length) {
    append(stack.at(-1)!.end);
    stack.pop();
  }
}
