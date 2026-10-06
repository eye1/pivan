import { describe, expect, it } from "vitest";
import { packCockpitTabs } from "../features/cockpit/ui/cockpitTabLayout";

describe("Cockpit two-row packing", () => {
  it("uses one row at the exact fitting width, including gaps", () => {
    expect(packCockpitTabs([60, 80, 50], 198, 4)).toEqual([
      { row: 1, offset: 0 },
      { row: 1, offset: 64 },
      { row: 1, offset: 148 },
    ]);
  });

  it("wraps the first non-fitting button and preserves row-major order", () => {
    expect(packCockpitTabs([60, 80, 50], 197, 4)).toEqual([
      { row: 1, offset: 0 },
      { row: 1, offset: 64 },
      { row: 2, offset: 0 },
    ]);
  });

  it("never creates a third row, retaining an overflowing second row", () => {
    expect(packCockpitTabs([60, 80, 50, 90], 60, 4)).toEqual([
      { row: 1, offset: 0 },
      { row: 2, offset: 0 },
      { row: 2, offset: 84 },
      { row: 2, offset: 138 },
    ]);
  });

  it("keeps an individually overwide first button whole even at zero width", () => {
    expect(packCockpitTabs([90, 50], 0, 4)).toEqual([
      { row: 1, offset: 0 },
      { row: 2, offset: 0 },
    ]);
    expect(packCockpitTabs([], 0, 4)).toEqual([]);
  });

  it("reflows when badge widths grow, then returns to one row on widening", () => {
    expect(packCockpitTabs([60, 80, 50], 200, 4).map(({ row }) => row)).toEqual([1, 1, 1]);
    expect(packCockpitTabs([60, 100, 50], 200, 4).map(({ row }) => row)).toEqual([1, 1, 2]);
    expect(packCockpitTabs([60, 100, 50], 218, 4).map(({ row }) => row)).toEqual([1, 1, 1]);
  });
});
