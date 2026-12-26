type Bounds = Pick<DOMRect, 'top' | 'bottom' | 'left' | 'right'>;
type Viewport = { height: number; width: number; direction: 'up' | 'down' };

// Positions are relative to the viewport at dispatch, including any layout changes.
export function readingOrder(
  positions: readonly Bounds[],
  { height, width, direction }: Viewport,
  precedes = (a: number, b: number) => a < b,
) {
  const candidates: { index: number; distance: number }[] = [];
  let bestGroup = Infinity;
  for (const [index, { top, bottom, left, right }] of positions.entries()) {
    const inColumn = left < width && right > 0;
    const visible = inColumn && top < height && bottom > 0;
    const distance = Math.hypot(Math.max(top - height, -bottom, 0), Math.max(left - width, -right, 0));
    const ahead = inColumn && (direction === 'up' ? bottom <= 0 : top >= height) && distance <= 2 * height;
    const group = visible ? 0 : ahead ? 1 : 2;
    if (group < bestGroup) {
      candidates.length = 0;
      bestGroup = group;
    }
    if (group === bestGroup) candidates.push({ index, distance });
  }
  // Never fill a request with passages from a lower priority range.
  return candidates.sort((a, b) => a.distance - b.distance || (precedes(a.index, b.index) ? -1 : 1))
    .map(item => item.index);
}
