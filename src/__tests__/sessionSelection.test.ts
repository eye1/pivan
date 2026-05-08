import { describe, it, expect } from "vitest";
import { resolveRememberedTaskPath } from "../harness/selection";

const MAP = { 1: "/epics/E0007/T024", 2: "/epics/E0007/T025" };

describe("resolveRememberedTaskPath", () => {
  it("undefined override → falls back to map value", () => {
    expect(resolveRememberedTaskPath(undefined, MAP, 1)).toBe("/epics/E0007/T024");
  });

  it("null override → explicit clear, ignores map (T024 stale-closure fix)", () => {
    // This was the bug: null ?? MAP[1] resolved to MAP[1]. Now null is treated as explicit clear.
    expect(resolveRememberedTaskPath(null, MAP, 1)).toBeNull();
  });

  it("string override → uses override, ignores map", () => {
    expect(resolveRememberedTaskPath("/epics/E0007/T999", MAP, 1)).toBe("/epics/E0007/T999");
  });

  it("undefined override, session not in map → null", () => {
    expect(resolveRememberedTaskPath(undefined, MAP, 99)).toBeNull();
  });

  it("undefined override, map value is null → null", () => {
    const mapWithNull = { 1: null };
    expect(resolveRememberedTaskPath(undefined, mapWithNull, 1)).toBeNull();
  });

  it("empty string override → treats as falsy string (not null, still an override)", () => {
    // Empty string is a defined override value — returned as-is
    expect(resolveRememberedTaskPath("", MAP, 1)).toBe("");
  });
});
