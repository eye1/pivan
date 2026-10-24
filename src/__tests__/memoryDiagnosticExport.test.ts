import { describe, expect, it, vi } from "vitest";
import { buildMemoryDiagnosticExport } from "../lib/memoryDiagnosticExport";
import {
  getMemoryDiagnosticLifecycleStats,
  projectMemoryDiagnosticExport,
} from "../shared/diagnostics/memoryDiagnosticExport";
import { sessionShellLifetime } from "../lib/sessionShellLifetime";
import type { AboutInfo } from "../services/about";
import type { MemorySnapshot } from "../services/workspace";
import type { UiProfilerSummary } from "../lib/uiResponsivenessProfiler";

const ABOUT: AboutInfo = {
  appName: "Pivan",
  packageName: "pivan",
  version: "0.1.0",
  buildMode: "production",
  commitSha: "abc123",
  uiReloadCount: 0,
  workspaceRoot: "/Users/example/ws",
  devInstanceId: null,
  devPort: null,
  devBridgePort: "17654",
  os: "macos",
  arch: "aarch64",
  pid: 123,
  piRuntime: {
    activeSource: "bundled",
    overrideSource: null,
    bundledPackage: "@earendil-works/pi-coding-agent",
    bundledExpectedVersion: "0.81.1",
    bundled: {
      status: "available",
      path: "/app/Resources/bundled-pi-cli/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js",
      version: "0.81.1",
      reason: null,
    },
    system: { status: "available", path: "/usr/local/bin/pi", version: "0.81.1", reason: null },
    node: { status: "available", path: "/usr/local/bin/node", version: "v22.0.0", reason: null },
    npmRole: "npm is not required at runtime",
  },
};

describe("passive lifetime export", () => {
  const row = { observations: 3, tracked: 2, collected: 1, notCollected: 1, evicted: 1 };
  const stats = {
    trackingStartedAtMs: 1234,
    supported: true,
    counts: { workspaceSummary: row, renamePiSession: row, openPiSession: row },
  };
  const project = (value = stats) =>
    projectMemoryDiagnosticExport({
      about: ABOUT,
      memory: MEMORY,
      generatedVia: "script",
      generatedAt: "test",
      sessionShellLifetime: value,
    }).sessionShellLifetime;

  it("samples once per explicit export through the real platform builder", () => {
    const sample = vi.spyOn(sessionShellLifetime, "sample").mockReturnValue(stats);
    try {
      const report = buildMemoryDiagnosticExport({
        about: ABOUT,
        memory: MEMORY,
        generatedVia: "script",
      });
      expect(sample).toHaveBeenCalledTimes(1);
      expect(report.sessionShellLifetime).toEqual({ ...stats, capacityPerRole: 64 });
    } finally {
      sample.mockRestore();
    }
  });

  it("copies only fixed numeric fields and roles, never arbitrary targets or extra labels", () => {
    const extra = { ...row, target: { secretPayload: "private-body" } };
    const report = project({
      ...stats,
      counts: { workspaceSummary: extra, renamePiSession: extra, openPiSession: extra },
    });
    expect(report).toEqual({ ...stats, capacityPerRole: 64 });
    expect(JSON.stringify(report)).not.toContain("private-body");
    expect(report!.counts!.workspaceSummary).not.toBe(extra);
  });

  it("rejects invalid, contradictory or oversized numeric observations", () => {
    for (const extra of [
      { collected: -1 },
      { tracked: 65 },
      { notCollected: 9 },
      { evicted: 2 },
      { observations: Infinity },
    ]) {
      expect(
        project({ ...stats, counts: { ...stats.counts, workspaceSummary: { ...row, ...extra } } }),
      ).toBeNull();
    }
  });

  it("keeps unavailable and unsampled distinct from zero collected", () => {
    const base = {
      about: ABOUT,
      memory: MEMORY,
      generatedVia: "script" as const,
      generatedAt: "test",
    };
    expect(projectMemoryDiagnosticExport(base).sessionShellLifetime).toBeNull();
    expect(
      projectMemoryDiagnosticExport({
        ...base,
        sessionShellLifetime: { trackingStartedAtMs: 1234, supported: false, counts: null },
      }).sessionShellLifetime,
    ).toEqual({ trackingStartedAtMs: 1234, supported: false, capacityPerRole: 64, counts: null });
  });
});

const bucket = (count: number) => ({ count });

const footprintBucket = (count: number, totalKb: number, largestKb = totalKb) => ({
  count,
  totalKb,
  largestKb,
});

const MEMORY: MemorySnapshot = {
  appPid: 123,
  appIdentity: "123:birth",
  attributionStatus: "verified",
  sampleId: "sample-1",
  measuredAtMs: 1000,
  webContentCount: 2,
  webContent: bucket(2),
  webKitGpu: bucket(1),
  webKitNetworking: bucket(1),
  directPiChildren: bucket(1),
  defunctDirectPiChildren: 1,
  otherDirectChildren: bucket(0),
  processes: {
    webContent: [],
    webKitGpu: [],
    webKitNetworking: [],
    directPiChildren: [],
    otherDirectChildren: [],
    defunctDirectChildren: [],
  },
  footprintStatus: "available",
  footprintError: null,
  footprintTotalKb: 1_000_000,
  appFootprintKb: 210_000,
  webContentFootprint: footprintBucket(2, 720_000, 600_000),
  webKitGpuFootprint: footprintBucket(1, 60_000),
  webKitNetworkingFootprint: footprintBucket(1, 10_000),
  footprintAgeMs: 0,
  footprintDurationMs: 250,
  primaryFootprintStatus: "available",
  primaryFootprintError: null,
  primaryFootprintDurationMs: 120,
  diagnosticFootprintStatus: "timeout",
  diagnosticFootprintError: "footprint timed out after 2500 ms",
  diagnosticFootprintDurationMs: null,
};

it("removes legacy resident fields recursively and reports unknown for incomplete ownership", () => {
  const legacy = {
    ...MEMORY,
    attributionStatus: "unavailable",
    appRssKb: 987654,
    webContent: { ...MEMORY.webContent, totalRssKb: 987654 },
    processes: {
      ...MEMORY.processes,
      webContent: [
        {
          pid: 20,
          ppid: 1,
          rssKb: 987654,
          footprintKb: null,
          processIdentity: null,
          elapsedSeconds: 1,
          stat: "S",
          commandBasename: "WebContent",
        },
      ],
    },
  };
  const report = buildMemoryDiagnosticExport({
    about: ABOUT,
    memory: legacy,
    generatedVia: "script",
  });
  expect(JSON.stringify(report)).not.toMatch(/rss|987654/i);
  expect(report.interpretation.primaryMetric).toContain("unknown");
});

const PROFILER: UiProfilerSummary = {
  enabled: true,
  startedAt: "2026-07-17T12:00:00.000Z",
  updatedAt: "2026-07-17T12:00:01.000Z",
  bucketCount: 1,
  droppedBucketCount: 0,
  totalEventCount: 1,
  totalDurationMs: 120,
  recentEventLimit: 150,
  recentEventMinDurationMs: 8,
  recentEvents: [
    {
      at: "2026-07-17T12:00:01.000Z",
      sourceKind: "redux-action",
      sourceLabel: "tabs/tabContentSaved",
      durationMs: 120,
      metadata: { promptText: { length: 18 } },
    },
  ],
  topByTotalDuration: [
    {
      sourceKind: "redux-action",
      sourceLabel: "tabs/tabContentSaved",
      count: 1,
      totalDurationMs: 120,
      maxDurationMs: 120,
      avgDurationMs: 120,
      p95DurationMs: 120,
      firstSeen: "2026-07-17T12:00:00.000Z",
      lastSeen: "2026-07-17T12:00:01.000Z",
      metadata: { promptText: { length: 18 } },
    },
  ],
  topByFrequency: [],
};

describe("memoryDiagnosticExport", () => {
  it("builds a bounded redacted export without raw activity payloads", () => {
    const lifecycle = getMemoryDiagnosticLifecycleStats({
      piRpcSessions: {
        one: {
          isConnected: true,
          isRunning: false,
          status: "idle",
          activityLog: [{ type: "user-input", text: "do not export this prompt" }],
        },
        two: {
          isConnected: true,
          isRunning: true,
          status: "running",
          activityLog: [
            { type: "assistant", text: "do not export this transcript" },
            { type: "tool", text: "do not export this tool body" },
          ],
        },
      },
      registeredCockpitSessionIds: [1],
      harnessSessionActivity: { 1: { last: "busy" } },
      cockpitSessionRecords: { 1: { taskPath: "/ws/epics/E/T" } },
      diffRecordIds: ["diff-1"],
      diffSessionIndex: { 1: ["diff-1"] },
    });

    // Lifecycle projection is shared with the bridge; DOM sampling is covered by
    // the connected bridge suite, not the deleted About-only sampler.
    const dom = { lifecycle };
    const report = buildMemoryDiagnosticExport({
      about: ABOUT,
      memory: MEMORY,
      dom,
      profiler: PROFILER,
      webview: {
        href: "pivan://localhost/",
        origin: "pivan://localhost",
        protocol: "pivan:",
        hostname: "localhost",
        mode: "production",
        pivanIdentifiable: true,
      },
      generatedAt: "2026-07-17T12:00:00.000Z",
      generatedVia: "dev-bridge",
      profilerLimit: 15,
    });

    expect(report.schemaVersion).toBe("pivan.memory-diagnostic.v2");
    expect(report.ownership).toBeNull();
    expect(report.bounds.ownershipScanLimits).toEqual({
      tabs: 512,
      indexedDiffRecords: 10_000,
      agentDiffSnapshots: 10_000,
      hunksPerGroup: 10_000,
    });
    expect(JSON.stringify(report)).not.toMatch(/rss/i);
    expect(report.bounds.rawPromptContentIncluded).toBe(false);
    expect(report.dom?.lifecycle.activityLogEntryCount).toBe(3);
    expect(report.dom?.lifecycle.activityLogEstimatedChars).toBeGreaterThan(0);
    expect(report.dom?.lifecycle.sessionSummaries).toEqual([
      expect.objectContaining({
        ordinal: 1,
        status: "idle",
        isConnected: true,
        isRunning: false,
        activityLogEntryCount: 1,
      }),
      expect.objectContaining({
        ordinal: 2,
        status: "running",
        isConnected: true,
        isRunning: true,
        activityLogEntryCount: 2,
      }),
    ]);
    expect(JSON.stringify(report)).not.toContain("do not export this prompt");
    expect(JSON.stringify(report)).not.toContain("do not export this transcript");
    expect(JSON.stringify(report)).not.toContain("do not export this tool body");
    expect(report.memory.webContentFootprint.totalKb).toBe(720_000);
    expect(report.interpretation.primaryMetric).toBe(
      "backend + verified WebContent physical footprint",
    );
    expect(report.interpretation.caveats[0]).toContain(
      "Helper footprint diagnostics are partial/unavailable (timeout)",
    );
    expect(report.profiler?.topByTotalDuration[0]?.metadata).toMatchObject({
      promptText: { length: 18 },
    });
    expect(report.profiler?.recentEvents[0]).toMatchObject({
      sourceKind: "redux-action",
      sourceLabel: "tabs/tabContentSaved",
      durationMs: 120,
      metadata: { promptText: { length: 18 } },
    });
  });
});
