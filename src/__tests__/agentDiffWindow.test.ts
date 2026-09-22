import { describe, it, expect } from "vitest";
import {
  DIFF_EDIT_WINDOW_SIZE,
  computeEditWindow,
  initialWindowStart,
} from "../features/cockpit/domain/cockpit";

// ---------------------------------------------------------------------------
// DIFF_EDIT_WINDOW_SIZE
// ---------------------------------------------------------------------------

describe("DIFF_EDIT_WINDOW_SIZE", () => {
  it("is 5", () => {
    expect(DIFF_EDIT_WINDOW_SIZE).toBe(5);
  });
});

// ---------------------------------------------------------------------------
// computeEditWindow
// ---------------------------------------------------------------------------

describe("computeEditWindow", () => {
  const edits = [
    { ts: 1000, before: "a0", after: "b0" },
    { ts: 1100, before: "a1", after: "b1" },
    { ts: 1200, before: "a2", after: "b2" },
    { ts: 1300, before: "a3", after: "b3" },
    { ts: 1400, before: "a4", after: "b4" },
    { ts: 1500, before: "a5", after: "b5" },
    { ts: 1600, before: "a6", after: "b6" },
    { ts: 1700, before: "a7", after: "b7" },
    { ts: 1800, before: "a8", after: "b8" },
    { ts: 1900, before: "a9", after: "b9" },
  ];

  it("full window from start (10 edits, start=0)", () => {
    const result = computeEditWindow(edits, 0);
    expect(result.visibleEdits).toHaveLength(5);
    expect(result.visibleEdits[0]).toBe(edits[0]);
    expect(result.visibleEdits[4]).toBe(edits[4]);
    expect(result.olderCount).toBe(0);
    expect(result.newerCount).toBe(5);
  });

  it("middle window (10 edits, start=3)", () => {
    const result = computeEditWindow(edits, 3);
    expect(result.visibleEdits).toHaveLength(5);
    expect(result.visibleEdits[0]).toBe(edits[3]);
    expect(result.visibleEdits[4]).toBe(edits[7]);
    expect(result.olderCount).toBe(3);
    expect(result.newerCount).toBe(2);
  });

  it("last partial window (10 edits, start=8)", () => {
    const result = computeEditWindow(edits, 8);
    expect(result.visibleEdits).toHaveLength(2);
    expect(result.visibleEdits[0]).toBe(edits[8]);
    expect(result.visibleEdits[1]).toBe(edits[9]);
    expect(result.olderCount).toBe(8);
    expect(result.newerCount).toBe(0);
  });

  it("empty array", () => {
    const result = computeEditWindow([], 0);
    expect(result.visibleEdits).toHaveLength(0);
    expect(result.olderCount).toBe(0);
    expect(result.newerCount).toBe(0);
  });

  it("fewer than window size (2 edits, start=0)", () => {
    const short = edits.slice(0, 2);
    const result = computeEditWindow(short, 0);
    expect(result.visibleEdits).toHaveLength(2);
    expect(result.olderCount).toBe(0);
    expect(result.newerCount).toBe(0);
  });

  it("windowEnd never exceeds edits.length", () => {
    const result = computeEditWindow(edits, 7);
    expect(result.windowEnd).toBe(10); // min(7+5, 10) = 10
  });
});

// ---------------------------------------------------------------------------
// initialWindowStart
// ---------------------------------------------------------------------------

describe("initialWindowStart", () => {
  it("more than window size (10) returns 5", () => {
    expect(initialWindowStart(10)).toBe(5);
  });

  it("fewer than window size (3) returns 0", () => {
    expect(initialWindowStart(3)).toBe(0);
  });

  it("exactly window size (5) returns 0", () => {
    expect(initialWindowStart(5)).toBe(0);
  });

  it("zero returns 0", () => {
    expect(initialWindowStart(0)).toBe(0);
  });

  it("one returns 0", () => {
    expect(initialWindowStart(1)).toBe(0);
  });
});
