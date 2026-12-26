type Bounds = Pick<DOMRect, 'top' | 'bottom' | 'left' | 'right'>;
type Viewport = { height: number; width: number; direction: 'up' | 'down' };

// Positions are relative to the viewport at dispatch, including any layout changes.
export function nextReadingIndex(
  positions: readonly Bounds[],
  { height, width, direction }: Viewport,
  precedes = (a: number, b: number) => a < b,
) {
  let best = 0;
  let bestDistance = Infinity;
  let bestGroup = Infinity;
  for (const [index, { top, bottom, left, right }] of positions.entries()) {
    const inColumn = left < width && right > 0;
    const visible = inColumn && top < height && bottom > 0;
    const distance = Math.hypot(Math.max(top - height, -bottom, 0), Math.max(left - width, -right, 0));
    const ahead = inColumn && (direction === 'up' ? bottom <= 0 : top >= height) && distance <= 2 * height;
    const group = visible ? 0 : ahead ? 1 : 2;
    if (group < bestGroup || (group === bestGroup && (
      distance < bestDistance || (distance === bestDistance && precedes(index, best))
    ))) {
      best = index;
      bestDistance = distance;
      bestGroup = group;
    }
  }
  return best;
}
