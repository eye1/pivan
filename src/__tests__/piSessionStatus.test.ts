import { describe, expect, it } from "vitest";
import { deriveSessionElapsed, formatSessionElapsedMs } from "../shared/piSessionStatus";
import { normalizeThinkingLevel } from "../shared/piThinkingLevel";
import type { PiRpcActivityEntry } from "../shared/piActivity";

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
    expect(
      deriveSessionElapsed([
        { type: "status", status: "connected", ts: 1000 },
        { type: "status", status: "idle", ts: 1000 + ms },
      ]),
    ).toEqual({ ms, label });
  });

  it("derives elapsed time from reliable first and last current activity timestamps", () => {
    const activityLog: PiRpcActivityEntry[] = [
      { type: "status", status: "connected", ts: 1_000 },
      { type: "user-input", text: "hello", ts: 2_000 },
      { type: "tool-result", toolUseId: "read-1", content: "ok", isError: false, ts: 126_000 },
    ];

    expect(deriveSessionElapsed(activityLog)).toEqual({ ms: 125_000, label: "2m 05s" });
  });

  it("formats compact second and hour elapsed labels", () => {
    expect(
      deriveSessionElapsed([
        { type: "status", status: "connected", ts: 1_000 },
        { type: "status", status: "idle", ts: 9_900 },
      ]),
    ).toEqual({ ms: 8_900, label: "8s" });
    expect(
      deriveSessionElapsed([
        { type: "status", status: "connected", ts: 1_000 },
        { type: "status", status: "idle", ts: 3_661_000 },
      ]),
    ).toEqual({ ms: 3_660_000, label: "1h 01m" });
  });

  it("omits elapsed time when timestamps are insufficient or invalid", () => {
    expect(deriveSessionElapsed([{ type: "status", status: "connected", ts: 1_000 }])).toBeNull();
    expect(
      deriveSessionElapsed([
        { type: "status", status: "connected", ts: 2_000 },
        { type: "status", status: "idle", ts: 1_000 },
      ]),
    ).toBeNull();
  });

  it("normalizes thinking level labels without inventing defaults", () => {
    expect(normalizeThinkingLevel(" high ")).toBe("high");
    expect(normalizeThinkingLevel(" ")).toBeNull();
    expect(normalizeThinkingLevel(undefined)).toBeNull();
  });
});
