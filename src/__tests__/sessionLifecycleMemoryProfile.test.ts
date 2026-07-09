import { describe, expect, it } from "vitest";
import {
  classifyMemoryTrend,
  formatSampleTable,
  summarizeSample,
} from "../../scripts/session_lifecycle_memory_profile.mjs";

type Phase = "baseline" | "settled";

const makeSample = (
  cycle: number | null,
  phase: Phase,
  processTreeTotalRssKb: number,
  webContentTotalRssKb = 100_000,
) => ({
  label: `${phase}-${cycle ?? "baseline"}`,
  cycle,
  phase,
  capturedAt: "2026-07-09T00:00:00.000Z",
  build: {},
  memory: {
    appRssKb: processTreeTotalRssKb / 2,
    totalRssKb: processTreeTotalRssKb,
    processTreeTotalRssKb,
    webContent: { count: 1, totalRssKb: webContentTotalRssKb, largestRssKb: webContentTotalRssKb },
    webKitGpu: { count: 1, totalRssKb: 10_000, largestRssKb: 10_000 },
    webKitNetworking: { count: 1, totalRssKb: 1_000, largestRssKb: 1_000 },
    directPiChildren: { count: 0, totalRssKb: 0, largestRssKb: 0 },
    defunctDirectPiChildren: 0,
    otherDirectChildren: { count: 0, totalRssKb: 0, largestRssKb: 0 },
  },
  dom: { totalElements: 100, hiddenElements: 10, piSessions: { total: 0, visible: 0, hidden: 0 } },
  lifecycle: { activityLogEntryCount: 0, activityLogEstimatedChars: 0 },
});

describe("session lifecycle memory profile helpers", () => {
  it("classifies monotonic retained growth after settled lifecycle cycles", () => {
    const samples = [
      makeSample(null, "baseline", 100_000),
      makeSample(1, "settled", 150_000),
      makeSample(2, "settled", 215_000),
      makeSample(3, "settled", 285_000),
    ];

    expect(classifyMemoryTrend(samples).classification).toBe("monotonic-growth");
  });

  it("classifies stable settled samples as a plateau instead of a leak", () => {
    const samples = [
      makeSample(null, "baseline", 100_000),
      makeSample(1, "settled", 160_000),
      makeSample(2, "settled", 168_000),
      makeSample(3, "settled", 163_000),
    ];

    const result = classifyMemoryTrend(samples, { growthThresholdKb: 50_000 });
    expect(result.classification).toBe("plateau");
    expect(result.reason).toContain("plateau window");
  });

  it("summarizes bridge diagnostics without retaining raw state or prompt content", () => {
    const raw = summarizeSample({
      label: "cycle-1-closed",
      phase: "closed",
      cycle: 1,
      capturedAt: "2026-07-09T00:00:00.000Z",
      about: { version: "0.1.15", buildMode: "development", commitSha: "abc123", pid: 42 },
      memory: {
        appRssKb: 10,
        processTreeTotalRssKb: 20,
        webContent: { count: 1, totalRssKb: 8, largestRssKb: 8 },
        directPiChildren: { count: 0, totalRssKb: 0, largestRssKb: 0 },
        defunctDirectPiChildren: 2,
      },
      dom: {
        totalElements: 12,
        hiddenElements: 3,
        piSessions: { total: 1, visible: 0, hidden: 1 },
        lifecycle: {
          piRpcSessionCount: 0,
          activityLogEntryCount: 4,
          activityLogEstimatedChars: 1234,
        },
      },
    });

    expect(raw.build).toMatchObject({ version: "0.1.15", commitSha: "abc123", pid: 42 });
    expect(raw.lifecycle.activityLogEntryCount).toBe(4);
    expect(JSON.stringify(raw)).not.toContain("prompt");
  });

  it("formats a compact table with memory and lifecycle columns", () => {
    const table = formatSampleTable([makeSample(null, "baseline", 100_000)]);
    expect(table).toContain("cycle");
    expect(table).toContain("activity");
    expect(table).toContain("98M");
  });
});
