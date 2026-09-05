import { describe, expect, it } from "vitest";
import {
  buildMemoryDiagnosticExport,
  getMemoryDiagnosticDomStats,
  getMemoryDiagnosticLifecycleStats,
} from "../lib/memoryDiagnosticExport";
import type { AboutInfo } from "../services/about";
import type { MemorySnapshot } from "../services/workspace";
import type { UiProfilerSummary } from "../lib/uiResponsivenessProfiler";

const ABOUT: AboutInfo = {
  appName: "Pivan",
  packageName: "pivan",
  version: "0.1.0",
  buildMode: "production",
  commitSha: "abc123",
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

const bucket = (count: number, totalRssKb: number, largestRssKb = totalRssKb) => ({
  count,
  totalRssKb,
  largestRssKb,
});

const footprintBucket = (count: number, totalKb: number, largestKb = totalKb) => ({
  count,
  totalKb,
  largestKb,
});

const MEMORY: MemorySnapshot = {
  appPid: 123,
  appRssKb: 200_000,
  webContentCount: 2,
  webContentTotalRssKb: 900_000,
  webContentLargestRssKb: 700_000,
  webContent: bucket(2, 900_000, 700_000),
  webKitGpu: bucket(1, 80_000),
  webKitNetworking: bucket(1, 12_000),
  directPiChildren: bucket(1, 55_000),
  defunctDirectPiChildren: 1,
  otherDirectChildren: bucket(0, 0),
  processes: {
    webContent: [],
    webKitGpu: [],
    webKitNetworking: [],
    directPiChildren: [],
    otherDirectChildren: [],
    defunctDirectChildren: [],
  },
  totalRssKb: 900_000,
  processTreeTotalRssKb: 1_247_000,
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

    document.body.innerHTML = `<main><section class="task-cockpit-surface"><button class="task-cockpit-tab active">Session</button><pre>summary only</pre></section></main>`;
    const dom = getMemoryDiagnosticDomStats(lifecycle);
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

    expect(report.schemaVersion).toBe("pivan.memory-diagnostic.v1");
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
    expect(report.interpretation.primaryMetric).toBe("backend + WebContent physical footprint");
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
