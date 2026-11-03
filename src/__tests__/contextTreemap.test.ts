import { describe, expect, it } from "vitest";
import { layoutContextTreemap } from "../features/cockpit/domain/contextTreemap";
import type { ContextSegmentId } from "../shared/contextComposition";

const ids: ContextSegmentId[] = [
  "instructions",
  "tools",
  "conversation",
  "toolActivity",
  "readMaterial",
  "injected",
  "summaries",
  "images",
  "unattributed",
  "empty",
];
const shares = (values: number[]) => values.map((percent, index) => ({ id: ids[index], percent }));

describe("context squarified treemap", () => {
  it.each([
    [20, 5, 75],
    [100],
    [0, 100, 0],
    [10, 10, 10, 10, 10, 10, 10, 10, 10, 10],
    [0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 99.1],
    [24, 20, 16, 12, 10, 8, 5, 3, 1.9, 0.1],
  ])("preserves areas, bounds, coverage and non-overlap for %j", (...values) => {
    const segments = shares(values);
    const tiles = layoutContextTreemap(segments, 120, 100);
    expect(tiles).toHaveLength(values.filter((v) => v > 0).length);
    expect(tiles).toEqual(layoutContextTreemap(segments, 120, 100));
    let area = 0;
    for (const tile of tiles) {
      for (const coordinate of [tile.x, tile.y, tile.width, tile.height]) {
        expect(Number.isFinite(coordinate)).toBe(true);
        expect(coordinate).toBeGreaterThanOrEqual(-1e-8);
      }
      expect(tile.x + tile.width).toBeLessThanOrEqual(120 + 1e-8);
      expect(tile.y + tile.height).toBeLessThanOrEqual(100 + 1e-8);
      const percent = segments.find(({ id }) => id === tile.id)!.percent;
      expect(tile.width * tile.height).toBeCloseTo(percent * 120, 8);
      area += tile.width * tile.height;
      for (const other of tiles.filter((candidate) => candidate !== tile)) {
        const overlapWidth =
          Math.min(tile.x + tile.width, other.x + other.width) - Math.max(tile.x, other.x);
        const overlapHeight =
          Math.min(tile.y + tile.height, other.y + other.height) - Math.max(tile.y, other.y);
        expect(overlapWidth <= 1e-8 || overlapHeight <= 1e-8).toBe(true);
      }
    }
    expect(area).toBeCloseTo(12000, 8);
  });
  it("packs unequal shares in two dimensions, not equal cells or parallel strips", () => {
    const tiles = layoutContextTreemap(shares([20, 5, 75]), 120, 100);
    expect(tiles.map((tile) => tile.width * tile.height)).toEqual([9000, 2400, 600]);
    expect(tiles[1].y).not.toBe(tiles[2].y);
    expect(tiles[0].width / tiles[0].height).toBeCloseTo(0.9);
    expect(tiles[1].width / tiles[1].height).toBeCloseTo(0.375);
  });
  it("breaks size ties by stable input order without mutating the projection", () => {
    const segments = shares([25, 25, 25, 25]);
    const original = structuredClone(segments);
    expect(layoutContextTreemap(segments, 100, 100).map(({ id }) => id)).toEqual(ids.slice(0, 4));
    expect(segments).toEqual(original);
  });
  it.each([
    [0, 100],
    [100, 0],
    [-1, 100],
    [NaN, 100],
    [100, Infinity],
  ])("fails safely for invalid bounds %j x %j", (width, height) => {
    expect(layoutContextTreemap(shares([100]), width, height)).toEqual([]);
  });
  it.each([[], [0, 0], [20, 5], [NaN, 100], [-1, 101], [Infinity]])(
    "rejects invalid/non-projected shares %j",
    (...values) => {
      expect(layoutContextTreemap(shares(values), 120, 100)).toEqual([]);
    },
  );
});
