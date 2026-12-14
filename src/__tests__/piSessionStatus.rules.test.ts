import { describe, expect, it } from "vitest";
import { deriveSessionRangeElapsed, formatSessionElapsedMs } from "../shared/piSessionStatus";
import { normalizeThinkingLevel } from "../shared/piThinkingLevel";
const range = {
  sessionId: null,
  stopMessageId: null,
  complete: true,
  activityCount: 2,
  startMs: 1000,
  endMs: 1000,
};

describe("piSessionStatus", () => {
  it.each([
    [0, "0s"],
    [999, "0s"],
    [1250, "1s"],
    [37_600, "37s"],
    [59_999, "59s"],
    [60_000, "1m 00s"],
    [78_000, "1m 18s"],
    [125_000, "2m 05s"],
    [3_599_999, "59m 59s"],
    [3_600_000, "1h 00m"],
    [3_660_000, "1h 01m"],
    [90_061_999, "25h 01m"],
  ])("floors %i ms to the existing Elapsed label %s", (ms, label) => {
    expect(formatSessionElapsedMs(ms)).toBe(label);
    expect(deriveSessionRangeElapsed({ ...range, endMs: 1000 + ms })).toEqual({ ms, label });
  });
  it("omits missing, incomplete, insufficient and invalid ranges rather than using retained-tail timing", () => {
    expect(deriveSessionRangeElapsed(null)).toBeNull();
    expect(deriveSessionRangeElapsed({ ...range, complete: false })).toBeNull();
    expect(deriveSessionRangeElapsed({ ...range, activityCount: 1 })).toBeNull();
    expect(deriveSessionRangeElapsed({ ...range, endMs: 500 })).toBeNull();
    expect(deriveSessionRangeElapsed({ ...range, endMs: NaN })).toBeNull();
  });
  it("normalizes thinking level labels without inventing defaults", () => {
    expect(normalizeThinkingLevel(" high ")).toBe("high");
    expect(normalizeThinkingLevel(" ")).toBeNull();
    expect(normalizeThinkingLevel(undefined)).toBeNull();
  });
});
