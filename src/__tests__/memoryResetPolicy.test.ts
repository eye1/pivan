import { describe, expect, it } from "vitest";
import { memoryResetTier, effectiveMemoryBusy } from "../shared/diagnostics/memoryResetPolicy";

describe("proactive frontend memory policy", () => {
  it("uses strict decimal byte thresholds, never rounded display totals", () => {
    expect(memoryResetTier(2_000_000_000, false)).toBe(null);
    expect(memoryResetTier(2_000_000_001, false)).toBe("idle");
    expect(memoryResetTier(2_999_999_999, true)).toBe(null);
    expect(memoryResetTier(3_000_000_000, true)).toBe(null);
    expect(memoryResetTier(3_000_000_000, false)).toBe("idle");
    expect(memoryResetTier(3_000_000_001, true)).toBe("busy");
    for (const bytes of [-1, NaN, Infinity]) expect(memoryResetTier(bytes, false)).toBe(null);
  });
  it("counts question-only waits as idle but concurrent tools/compaction/streaming as busy", () => {
    const question = {
      isConnected: true,
      isRunning: true,
      activeQuestion: {},
      liveResponse: { phase: "paused", tools: {}, compacting: false },
    };
    expect(effectiveMemoryBusy([question])).toBe(false);
    expect(effectiveMemoryBusy([])).toBe(false);
    for (const phase of ["streaming", "waiting", "unknown"]) {
      expect(
        effectiveMemoryBusy([{ ...question, liveResponse: { ...question.liveResponse, phase } }]),
      ).toBe(true);
    }
    expect(
      effectiveMemoryBusy([
        { ...question, liveResponse: { ...question.liveResponse, tools: { hidden: "executing" } } },
      ]),
    ).toBe(true);
    expect(
      effectiveMemoryBusy([
        { ...question, liveResponse: { ...question.liveResponse, compacting: true } },
      ]),
    ).toBe(true);
    expect(effectiveMemoryBusy([{ ...question, isRestoringSession: true }])).toBe(true);
    expect(effectiveMemoryBusy([{ ...question, isConnected: false }])).toBe(true);
    expect(effectiveMemoryBusy([question, { isConnected: true, isRunning: true }])).toBe(true);
  });
});
