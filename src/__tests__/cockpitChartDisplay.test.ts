import { describe, expect, it } from "vitest";
import { timingDisplay } from "../features/cockpit/domain/timingDisplay";
import { groupContextDisplay } from "../features/cockpit/domain/contextDisplay";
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
const segments = (values: number[]) =>
  values.map((percent, index) => ({ id: ids[index], percent }));

describe("timing display cutoff (not accounting)", () => {
  it.each([0, 1, 499, 999, 1999, 1999.999, 2000, 2001])(
    "uses raw %sms for every category",
    (ms) => {
      for (let index = 0; index < 5; index++) {
        const values = [10000, 10000, 10000, 10000];
        if (index < 4) values[index] = ms;
        const totals = { wait: values[0], stream: values[1], tool: values[2], idle: values[3] };
        const before = { ...totals };
        const display = timingDisplay(
          totals,
          values.reduce((a, b) => a + b, 0) + (index === 4 ? ms : 0),
        );
        expect(display.shares?.[index]).toBe(
          ms < 2000 ? 0 : ms / (30000 + ms + (index === 4 ? 10000 : 0)),
        );
        expect(display.unknown).toBeCloseTo(index === 4 ? ms : 0, 8);
        expect(totals).toEqual(before);
      }
    },
  );
  it("keeps the numerical safety gate, full Unknown and mismatch independent of filtering", () => {
    expect(timingDisplay({ wait: 1000, stream: 1000, tool: 0, idle: 0 }, 2000)).toMatchObject({
      unknown: 0,
      shares: null,
    });
    expect(timingDisplay({ wait: 1000, stream: 0, tool: 0, idle: 0 }, 4000)).toMatchObject({
      unknown: 3000,
      shares: [0, 0, 0, 0, 1],
    });
    expect(
      timingDisplay({ wait: Number.MAX_SAFE_INTEGER, stream: 0, tool: 0, idle: 1 }, 1).shares,
    ).toBeNull();
    expect(timingDisplay({ wait: 3000, stream: NaN, tool: 0, idle: 0 }, 4000).shares).toBeNull();
    expect(timingDisplay(null, 2000).shares).toEqual([0, 0, 0, 0, 1]);
    expect(timingDisplay(null, 1999).shares).toBeNull();
    expect(
      timingDisplay({ wait: 159000, stream: 1000, tool: 0, idle: 0 }, 100000).mismatch,
    ).toContain("1m 00s (60.0%)");
  });
});

describe("context presentation grouping", () => {
  it.each([
    [100],
    [50, 50],
    [40, 30, 30],
    [40, 30, 20, 10],
    [40, 30, 20, 9, 1],
    [50, 20, 10, 10, 9.9, 0.1],
    [50, 20, 10, 10, 9.8, 0.2],
    [50, 20, 10, 10, 9.8, 0.1, 0.1],
    [20, 20, 20, 10, 10, 5, 5, 5, 4.9, 0.1],
    [10, 10, 10, 10, 10, 10, 10, 10, 10, 10],
  ])("preserves areas, ordering, stable identities and nonmutation for %j", (...values) => {
    const input = segments(values);
    const before = structuredClone(input);
    const model = groupContextDisplay(input);
    expect(input).toEqual(before);
    expect(model.legend.length).toBeLessThanOrEqual(6);
    const ranked = [...input].sort((a, b) => b.percent - a.percent);
    expect(model.legend.slice(0, 5).map(({ id }) => id)).toEqual(
      ranked.slice(0, 5).map(({ id }) => id),
    );
    const remainder = ranked.slice(5).reduce((sum, s) => sum + Math.round(s.percent * 10), 0);
    expect(model.legend.find(({ id }) => id === "other")?.percent).toBe(
      remainder > 1 ? remainder / 10 : undefined,
    );
    const tiles = layoutContextTreemap(model.layout, 120, 100);
    expect(tiles.length).toBeGreaterThan(0);
    expect(tiles.reduce((sum, tile) => sum + tile.width * tile.height, 0)).toBeCloseTo(12000, 8);
    for (const tile of tiles) {
      const share = model.layout.find(({ id }) => id === tile.id)!;
      expect(tile.width * tile.height).toBeCloseTo(share.percent * 120, 8);
      expect(tile.x + tile.width).toBeLessThanOrEqual(120 + 1e-8);
      expect(tile.y + tile.height).toBeLessThanOrEqual(100 + 1e-8);
      for (const other of tiles.filter((candidate) => candidate !== tile)) {
        expect(
          Math.min(tile.x + tile.width, other.x + other.width) - Math.max(tile.x, other.x) <=
            1e-8 ||
            Math.min(tile.y + tile.height, other.y + other.height) - Math.max(tile.y, other.y) <=
              1e-8,
        ).toBe(true);
      }
    }
    expect(
      tiles
        .filter(({ id }) => id !== "omitted")
        .map(({ id }) => id)
        .sort(),
    ).toEqual(model.legend.map(({ id }) => id).sort());
  });
  it("keeps Other sixth even when larger, and ranks Free normally", () => {
    const model = groupContextDisplay(segments(Array(10).fill(10)));
    expect(model.legend.map(({ id, percent }) => [id, percent])).toEqual([
      ["instructions", 10],
      ["tools", 10],
      ["conversation", 10],
      ["toolActivity", 10],
      ["readMaterial", 10],
      ["other", 50],
    ]);
    expect(
      groupContextDisplay([
        { id: "empty", percent: 90 },
        { id: "conversation", percent: 10 },
      ]).legend[0].id,
    ).toBe("empty");
    expect(groupContextDisplay(segments([0, 0, 100])).legend.map(({ id }) => id)).toEqual([
      "conversation",
    ]);
  });
});
