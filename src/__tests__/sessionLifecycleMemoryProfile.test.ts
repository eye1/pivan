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
  primaryFootprintKb: number,
  webContentFootprintKb = 100_000,
  options: { settleMs?: number; webContentCount?: number } = {},
) => ({
  label: `${phase}-${cycle ?? "baseline"}`,
  cycle,
  phase,
  capturedAt: "2026-07-09T00:00:00.000Z",
  ...(options.settleMs === undefined ? {} : { settleMs: options.settleMs }),
  build: {},
  memory: {
    appIdentity: "42:birth",
    sampleId: `sample-${cycle ?? "baseline"}-${options.settleMs ?? 0}`,
    attributionStatus: "verified",
    footprint: {
      status: "available",
      totalKb: primaryFootprintKb,
      appKb: primaryFootprintKb / 2,
      webContent: {
        count: options.webContentCount ?? 1,
        totalKb: webContentFootprintKb,
        largestKb: webContentFootprintKb,
      },
      helperStatus: "available",
      webKitGpu: { count: 1, totalKb: 10000, largestKb: 10000 },
    },
    webContent: { count: options.webContentCount ?? 1 },
    webKitGpu: { count: 1 },
    webKitNetworking: { count: 1 },
    directPiChildren: { count: 0 },
    defunctDirectPiChildren: 0,
    otherDirectChildren: { count: 0 },
    processes: {
      webContent: [],
      webKitGpu: [],
      webKitNetworking: [],
      directPiChildren: [],
      otherDirectChildren: [],
      defunctDirectChildren: [],
    },
  },
  dom: { totalElements: 100, hiddenElements: 10, piSessions: { total: 0, visible: 0, hidden: 0 } },
  lifecycle: {
    piRpcSessionCount: 0,
    connectedPiRpcSessions: 0,
    runningPiRpcSessions: 0,
    activeQuestionCount: 0,
    registeredCockpitSessionCount: 0,
    displayedPiTabCount: 0,
    harnessSessionActivityCount: 0,
    cockpitSessionRecordCount: 0,
    diffRecordCount: 0,
    diffSessionIndexCount: 0,
    activityLogEntryCount: 0,
    activityLogEstimatedChars: 0,
  },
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

  it("compares only the longest settled sample from each lifecycle cycle", () => {
    const samples = [
      makeSample(null, "baseline", 100_000),
      makeSample(1, "settled", 220_000, 100_000, { settleMs: 30_000 }),
      makeSample(1, "settled", 140_000, 100_000, { settleMs: 120_000 }),
      makeSample(2, "settled", 240_000, 100_000, { settleMs: 30_000 }),
      makeSample(2, "settled", 145_000, 100_000, { settleMs: 120_000 }),
    ];

    const result = classifyMemoryTrend(samples, { growthThresholdKb: 50_000 });
    expect(result.classification).toBe("plateau");
    expect(result.points).toBe(2);
  });

  it("flags large non-monotonic final growth with released lifecycle owners as a leak candidate", () => {
    const samples = [
      makeSample(null, "baseline", 100_000),
      makeSample(1, "settled", 200_000),
      makeSample(2, "settled", 150_000),
      makeSample(3, "settled", 230_000),
    ];

    const result = classifyMemoryTrend(samples, { growthThresholdKb: 50_000 });
    expect(result.classification).toBe("leak-candidate");
    expect(result.reason).toContain("counters returned to zero");
  });

  it("rejects cross-instance WebContent totals when helper counts change", () => {
    const samples = [
      makeSample(null, "baseline", 100_000, 80_000),
      makeSample(1, "settled", 160_000, 120_000),
      makeSample(2, "settled", 260_000, 220_000, { webContentCount: 2 }),
    ];

    const result = classifyMemoryTrend(samples, {
      metric: "webContentFootprintKb",
      growthThresholdKb: 50_000,
      requireStableHelperCounts: true,
    });
    expect(result.classification).toBe("contaminated-helper-set");
    expect(result.reason).toContain("helper counts changed");
  });

  it("summarizes bridge diagnostics without retaining raw state or prompt content", () => {
    const raw = summarizeSample({
      label: "cycle-1-closed",
      phase: "closed",
      cycle: 1,
      settleMs: 120_000,
      capturedAt: "2026-07-09T00:00:00.000Z",
      about: { version: "0.1.15", buildMode: "development", commitSha: "abc123", pid: 42 },
      memory: {
        appRssKb: 10,
        processTreeTotalRssKb: 20,
        webContent: { count: 1, totalRssKb: 8, largestRssKb: 8 },
        directPiChildren: { count: 0, totalRssKb: 0, largestRssKb: 0 },
        defunctDirectPiChildren: 2,
        footprintStatus: "available",
        footprintTotalKb: 18,
        appFootprintKb: 4,
        webContentFootprint: { count: 1, totalKb: 9, largestKb: 9 },
      },
      dom: {
        totalElements: 12,
        hiddenElements: 3,
        piSessions: { total: 1, visible: 0, hidden: 1 },
        lifecycle: {
          piRpcSessionCount: 0,
          harnessSessionActivityCount: 0,
          cockpitSessionRecordCount: 0,
          diffRecordCount: 0,
          diffSessionIndexCount: 0,
          activityLogEntryCount: 4,
          activityLogEstimatedChars: 1234,
        },
      },
    });

    expect(raw.build).toMatchObject({ version: "0.1.15", commitSha: "abc123", pid: 42 });
    expect(raw.settleMs).toBe(120_000);
    expect(raw.lifecycle.activityLogEntryCount).toBe(4);
    expect(raw.lifecycle.cockpitSessionRecordCount).toBe(0);
    expect(raw.memory.footprint).toMatchObject({
      status: "available",
      totalKb: 18,
      webContent: { count: 1, totalKb: 9 },
    });
    expect(JSON.stringify(raw)).not.toContain("prompt");
    expect(JSON.stringify(raw)).not.toMatch(/rss/i);
  });

  it("rejects unavailable values and cache replays rather than treating them as zero or growth", () => {
    const samples = [
      makeSample(null, "baseline", 100),
      makeSample(1, "settled", 200),
      makeSample(2, "settled", 300),
    ];
    samples[1].memory.footprint.status = "unavailable";
    expect(classifyMemoryTrend(samples).classification).toBe("insufficient-data");
    samples[1].memory.footprint.status = "available";
    samples[2].memory.sampleId = samples[1].memory.sampleId;
    expect(classifyMemoryTrend(samples).classification).toBe("insufficient-data");
  });

  it("rejects a cached baseline reused as a later supposedly independent checkpoint", () => {
    const samples = [
      makeSample(null, "baseline", 100_000),
      makeSample(1, "settled", 100_000),
      makeSample(2, "settled", 100_000),
    ];
    samples[2].memory.sampleId = samples[0].memory.sampleId;
    expect(classifyMemoryTrend(samples).classification).toBe("insufficient-data");
  });

  it("rejects missing sample IDs even when the other IDs are distinct", () => {
    const samples = [
      makeSample(null, "baseline", 100_000),
      makeSample(1, "settled", 160_000),
      makeSample(2, "settled", 230_000),
    ];
    samples[1].memory.sampleId = "";
    expect(classifyMemoryTrend(samples).classification).toBe("insufficient-data");
  });

  it("does not turn missing owner counters into a leak-candidate release witness", () => {
    const samples = [
      makeSample(null, "baseline", 100_000),
      makeSample(1, "settled", 200_000),
      makeSample(2, "settled", 150_000),
      makeSample(3, "settled", 230_000),
    ];
    // Older/partial reports are valid inputs, but missing counters are unknown.
    Reflect.deleteProperty(samples[1].lifecycle, "piRpcSessionCount");
    expect(classifyMemoryTrend(samples, { growthThresholdKb: 50_000 }).classification).toBe(
      "inconclusive",
    );
    expect(summarizeSample({ memory: {}, dom: {} }).lifecycle.piRpcSessionCount).toBeNull();
  });

  it("refuses missing helper-count evidence and does not print unverified footprint as valid", () => {
    const samples = [
      makeSample(null, "baseline", 100_000),
      makeSample(1, "settled", 180_000),
      makeSample(2, "settled", 260_000),
    ];
    Reflect.deleteProperty(samples[1].memory.webContent, "count");
    expect(classifyMemoryTrend(samples, { requireStableHelperCounts: true }).classification).toBe(
      "insufficient-data",
    );
    samples[0].memory.attributionStatus = "unavailable";
    expect(formatSampleTable([samples[0]])).toContain("n/a");
    expect(formatSampleTable([samples[0]])).not.toContain("98M");
  });

  it("formats a compact table with memory and lifecycle columns", () => {
    const table = formatSampleTable([makeSample(null, "baseline", 100_000)]);
    expect(table).toContain("cycle");
    expect(table).toContain("activity");
    expect(table).toContain("98M");
  });
});
