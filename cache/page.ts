import { expandMarkers, marker } from '../translation/code';
import type { Paragraph } from '../translation/protocol';

export type ProtectedParagraph = Paragraph & { count: number; markerOffset: number; group?: number };

// The validator orders ranges by source format. Store only translated offsets
// and paragraph-local placeholders. Number widths can change with the batch.
export function encodePage(source: ProtectedParagraph, item: Paragraph) {
  const markers = Array.from({ length: source.count }, (_, index) => marker(index));
  const local = expandMarkers(item.text, markers, source.markerOffset, item.formats);
  if (!local || !source.formats) return local?.text;
  return JSON.stringify({ text: local.text, ranges: local.formats?.map(({ start, end }) => [start, end]) });
}

function offsets(value: unknown): value is [number, number] {
  return Array.isArray(value) && value.length === 2 && value.every(Number.isSafeInteger);
}

export function decodePage(source: ProtectedParagraph, value: string) {
  const { id, formats, count, markerOffset } = source;
  const data: unknown = formats ? JSON.parse(value) : { text: value };
  if (!data || typeof data !== 'object' || !('text' in data) || typeof data.text !== 'string'
    || Object.keys(data).some(field => field !== 'text' && field !== 'ranges')) return;
  const ranges = 'ranges' in data ? data.ranges : undefined;
  const rebound = Array.isArray(ranges) && ranges.length === formats?.length && ranges.every(offsets)
    ? formats.map((format, i) => ({ ...format, start: ranges[i]![0], end: ranges[i]![1] }))
    : undefined;
  const markers = Array.from({ length: count }, (_, index) => marker(markerOffset + index));
  const item = expandMarkers(data.text, markers, 0, rebound);
  if (item) return { id, ...item };
}
