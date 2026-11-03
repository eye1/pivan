import type { ContextSegmentId } from "../../../shared/contextComposition";

interface Share {
  id: ContextSegmentId;
  percent: number;
}
interface ContextTile {
  id: ContextSegmentId;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Squarify the already-rounded capacity projection; never invent minimum tile areas. */
export function layoutContextTreemap(
  segments: readonly Share[],
  width: number,
  height: number,
): ContextTile[] {
  const chartArea = width * height;
  if (!Number.isFinite(chartArea) || chartArea <= 0 || width <= 0 || height <= 0) return [];
  if (segments.some(({ percent }) => !Number.isFinite(percent) || percent < 0)) return [];
  const total = segments.reduce((sum, { percent }) => sum + percent, 0);
  if (Math.abs(total - 100) > 1e-8) return [];
  const pending = segments
    .map(({ id, percent }, index) => ({ id, area: (percent / 100) * width * height, index }))
    .filter(({ area }) => area > 0)
    .sort((a, b) => b.area - a.area || a.index - b.index);
  const tiles: ContextTile[] = [];
  let x = 0;
  let y = 0;
  let remainingWidth = width;
  let remainingHeight = height;

  // Worst aspect ratio of a row laid against the remaining rectangle's short side.
  const worst = (row: typeof pending, side: number) => {
    const sum = row.reduce((area, item) => area + item.area, 0);
    return Math.max(
      (side * side * row[0].area) / (sum * sum),
      (sum * sum) / (side * side * row[row.length - 1].area),
    );
  };
  while (pending.length) {
    const side = Math.min(remainingWidth, remainingHeight);
    const row = [pending.shift()!];
    while (pending.length && worst([...row, pending[0]], side) <= worst(row, side)) {
      row.push(pending.shift()!);
    }
    const area = row.reduce((sum, item) => sum + item.area, 0);
    const column = remainingWidth >= remainingHeight;
    const thickness = area / side;
    let offset = 0;
    for (const item of row) {
      const length = item.area / thickness;
      tiles.push({
        id: item.id,
        x: x + (column ? 0 : offset),
        y: y + (column ? offset : 0),
        width: column ? thickness : length,
        height: column ? length : thickness,
      });
      offset += length;
    }
    if (column) {
      x += thickness;
      remainingWidth -= thickness;
    } else {
      y += thickness;
      remainingHeight -= thickness;
    }
  }
  return tiles.every((tile) => [tile.x, tile.y, tile.width, tile.height].every(Number.isFinite))
    ? tiles
    : [];
}
