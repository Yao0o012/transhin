type Bounds = Pick<DOMRect, 'top' | 'bottom' | 'left' | 'right'>;
type Viewport = { height: number; width: number; direction: 'up' | 'down' };

// Positions are relative to the viewport at dispatch, including any layout changes.
export function readingRanges(
  positions: readonly Bounds[],
  { height, width, direction }: Viewport,
  precedes = (a: number, b: number) => a < b,
) {
  const ranges: { index: number; distance: number }[][] = [[], [], []];
  for (const [index, { top, bottom, left, right }] of positions.entries()) {
    const inColumn = left < width && right > 0;
    const visible = inColumn && top < height && bottom > 0;
    const distance = Math.hypot(Math.max(top - height, -bottom, 0), Math.max(left - width, -right, 0));
    const ahead = inColumn && (direction === 'up' ? bottom <= 0 : top >= height) && distance <= 2 * height;
    const group = visible ? 0 : ahead ? 1 : 2;
    ranges[group]!.push({ index, distance });
  }
  // The other ranges can share an already requested input, but cannot
  // supply neighbours to the range being dispatched.
  return ranges.filter(items => items.length).map(items => items
    .sort((a, b) => a.distance - b.distance || (precedes(a.index, b.index) ? -1 : 1))
    .map(item => item.index));
}

export function readingOrder(...args: Parameters<typeof readingRanges>) {
  return readingRanges(...args)[0] ?? [];
}
