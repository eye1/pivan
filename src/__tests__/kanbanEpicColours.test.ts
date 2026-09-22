import { describe, expect, it } from "vitest";
import {
  assignEpicColours,
  epicColourIdentity,
  epicPillColours,
} from "../features/kanban/model/kanbanEpicColours";
import { workspaceLoaded, summaryRefreshed, workspaceSlice } from "../store/slices/workspaceSlice";
import { makeEpicSummary, makeWorkspaceSummary } from "./factories/index";

// WCAG relative luminance from the actual opaque HSL presentation tokens.
function luminance(hsl: string): number {
  const [hue, saturation, lightness] = hsl.match(/[\d.]+/g)!.map(Number);
  const s = saturation / 100;
  const l = lightness / 100;
  const a = s * Math.min(l, 1 - l);
  const rgb = [0, 8, 4].map((n) => {
    const k = (n + hue / 30) % 12;
    const channel = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
}

describe("Kanban epic colours", () => {
  it("allocates once per identity without mutating prior state or recycling absent slots", () => {
    const empty = {};
    expect(assignEpicColours(empty, [])).toBe(empty);
    const first = assignEpicColours(empty, ["a", "b", "a"]);
    expect(first).toEqual({ a: 0, b: 1 });
    expect(empty).toEqual({});
    expect(assignEpicColours(first, ["b", "a"])).toBe(first);
    expect(assignEpicColours(first, ["b"])).toBe(first);
    const extended = assignEpicColours(first, ["c"]);
    expect(extended).toEqual({ a: 0, b: 1, c: 2 });
    expect(assignEpicColours(extended, ["a", "b"])).toBe(extended);
    expect(assignEpicColours({}, ["b"])).toEqual({ b: 0 });
  });

  it("extends well beyond the seed palette without wrapping and keeps text contrast above 4.5:1", () => {
    const colours = Array.from({ length: 1000 }, (_, slot) => epicPillColours(slot));
    expect(new Set(colours.map((colour) => colour.backgroundColor)).size).toBe(1000);
    for (const colour of colours) {
      expect(
        (luminance(colour.color) + 0.05) / (luminance(colour.backgroundColor) + 0.05),
      ).toBeGreaterThanOrEqual(4.5);
    }
    const allocated = assignEpicColours(
      {},
      colours.map((_, index) => String(index)),
    );
    expect(Object.values(allocated)).toEqual(colours.map((_, index) => index));
  });

  it("splits hue gaps instead of generating near-collisions with the initial palette", () => {
    for (const count of [8, 16, 32]) {
      const hues = Array.from({ length: count }, (_, slot) =>
        Number(epicPillColours(slot).color.match(/[\d.]+/)![0]),
      ).sort((a, b) => a - b);
      const gaps = hues.map((hue, index) => (hues[(index + 1) % count] - hue + 360) % 360);
      expect(Math.min(...gaps)).toBe(360 / count);
    }
  });

  it("retains the app-session registry through load, refresh, empty summaries and workspace switches", () => {
    const epics = ["E0001", "E0002"].map((id) => makeEpicSummary({ id, path: `epics/${id}` }));
    const summary = makeWorkspaceSummary({ root: "/first", epics });
    const initial = workspaceSlice.reducer(undefined, workspaceLoaded(summary));
    const original = initial.epicColourAssignments;
    const reordered = workspaceSlice.reducer(
      initial,
      summaryRefreshed({ ...summary, epics: [...epics].reverse() }),
    );
    expect(reordered.epicColourAssignments).toBe(original);
    const absent = workspaceSlice.reducer(reordered, summaryRefreshed({ ...summary, epics: [] }));
    expect(absent.epicColourAssignments).toBe(original);
    const switched = workspaceSlice.reducer(
      absent,
      workspaceLoaded({ ...summary, root: "/second" }),
    );
    expect(switched.epicColourAssignments[epicColourIdentity("/second", epics[0].path)]).toBe(2);
    const restored = workspaceSlice.reducer(switched, workspaceLoaded(summary));
    for (const [identity, slot] of Object.entries(original)) {
      expect(restored.epicColourAssignments[identity]).toBe(slot);
    }
    const added = workspaceSlice.reducer(
      restored,
      summaryRefreshed({ ...summary, epics: [...epics, makeEpicSummary({ path: "epics/new" })] }),
    );
    expect(added.epicColourAssignments[epicColourIdentity(summary.root, "epics/new")]).toBe(4);
    expect(workspaceSlice.reducer(undefined, { type: "init" }).epicColourAssignments).toEqual({});
    expect(epicColourIdentity("a/b", "c")).not.toBe(epicColourIdentity("a", "b/c"));
  });
});
