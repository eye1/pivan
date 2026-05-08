import { describe, it, expect } from "vitest";
import {
  cockpitDiffKey,
  cockpitDiffModelPaths,
} from "../CockpitDiffPane";

// ---------------------------------------------------------------------------
// cockpitDiffKey
// ---------------------------------------------------------------------------

describe("cockpitDiffKey", () => {
  it("is stable for identical inputs", () => {
    const k1 = cockpitDiffKey("turn-1", 0, "path/to/file.ts");
    const k2 = cockpitDiffKey("turn-1", 0, "path/to/file.ts");
    expect(k1).toBe(k2);
  });

  it("changes when turnId changes", () => {
    const k1 = cockpitDiffKey("turn-1", 0, "path/to/file.ts");
    const k2 = cockpitDiffKey("turn-2", 0, "path/to/file.ts");
    expect(k1).not.toBe(k2);
  });

  it("changes when editIdx changes", () => {
    const k1 = cockpitDiffKey("turn-1", 0, "path/to/file.ts");
    const k2 = cockpitDiffKey("turn-1", 1, "path/to/file.ts");
    expect(k1).not.toBe(k2);
  });

  it("changes when editIdx is 'total'", () => {
    const k1 = cockpitDiffKey("turn-1", 0, "path/to/file.ts");
    const k2 = cockpitDiffKey("turn-1", "total", "path/to/file.ts");
    expect(k1).not.toBe(k2);
  });

  it("changes when path changes", () => {
    const k1 = cockpitDiffKey("turn-1", 0, "path/to/file.ts");
    const k2 = cockpitDiffKey("turn-1", 0, "path/to/other.ts");
    expect(k1).not.toBe(k2);
  });

  it("all dimensions are distinct", () => {
    const a = cockpitDiffKey("A", 0, "x");
    const b = cockpitDiffKey("B", 0, "x");
    const c = cockpitDiffKey("A", 1, "x");
    const d = cockpitDiffKey("A", 0, "y");
    const distinct = new Set([a, b, c, d]);
    expect(distinct.size).toBe(4);
  });
});

// ---------------------------------------------------------------------------
// cockpitDiffModelPaths
// ---------------------------------------------------------------------------

describe("cockpitDiffModelPaths", () => {
  it("original and modified paths differ", () => {
    const paths = cockpitDiffModelPaths("turn-1", 0, "file.ts");
    expect(paths.originalModelPath).not.toBe(paths.modifiedModelPath);
    expect(paths.originalModelPath).toContain("cockpit-original");
    expect(paths.modifiedModelPath).toContain("cockpit-modified");
  });

  it("paths change when turnId changes", () => {
    const p1 = cockpitDiffModelPaths("turn-1", 0, "file.ts");
    const p2 = cockpitDiffModelPaths("turn-2", 0, "file.ts");
    expect(p1.originalModelPath).not.toBe(p2.originalModelPath);
  });

  it("paths change when editIdx changes", () => {
    const p1 = cockpitDiffModelPaths("turn-1", 0, "file.ts");
    const p2 = cockpitDiffModelPaths("turn-1", 1, "file.ts");
    expect(p1.originalModelPath).not.toBe(p2.originalModelPath);
  });

  it("paths change when path changes", () => {
    const p1 = cockpitDiffModelPaths("turn-1", 0, "file.ts");
    const p2 = cockpitDiffModelPaths("turn-1", 0, "other.ts");
    expect(p1.originalModelPath).not.toBe(p2.originalModelPath);
  });

  it("key matches model path dimensions", () => {
    const key = cockpitDiffKey("turn-1", 2, "dir/file.ts");
    const paths = cockpitDiffModelPaths("turn-1", 2, "dir/file.ts");
    // Both original and modified paths contain the key's identifying segment
    const segment = "turn-1/2/dir/file.ts";
    expect(paths.originalModelPath).toContain(segment);
    expect(paths.modifiedModelPath).toContain(segment);
  });
});
