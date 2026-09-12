import { describe, expect, it } from "vitest";
import { classifyWebContentMemoryPressure } from "../lib/webContentMemoryPressure";
import type { MemorySnapshot } from "../services/workspace";
import type { ProjectFileTab } from "../types";

const BASE_SNAPSHOT: MemorySnapshot = {
  appPid: 1234,
  appRssKb: 100_000,
  webContentCount: 1,
  webContentTotalRssKb: 3_000_000,
  webContentLargestRssKb: 3_000_000,
  webContent: { count: 1, totalRssKb: 3_000_000, largestRssKb: 3_000_000 },
  webKitGpu: { count: 1, totalRssKb: 10_000, largestRssKb: 10_000 },
  webKitNetworking: { count: 1, totalRssKb: 5_000, largestRssKb: 5_000 },
  directPiChildren: { count: 0, totalRssKb: 0, largestRssKb: 0 },
  defunctDirectPiChildren: 0,
  otherDirectChildren: { count: 0, totalRssKb: 0, largestRssKb: 0 },
  processes: {
    webContent: [
      {
        pid: 42,
        ppid: 1,
        rssKb: 3_000_000,
        elapsedSeconds: 60,
        stat: "S",
        commandBasename: "WebContent",
      },
    ],
    webKitGpu: [],
    webKitNetworking: [],
    directPiChildren: [],
    otherDirectChildren: [],
    defunctDirectChildren: [],
  },
  totalRssKb: 3_100_000,
  processTreeTotalRssKb: 3_120_000,
  footprintStatus: "available",
  footprintError: null,
  footprintTotalKb: 2_500_000,
  appFootprintKb: 100_000,
  webContentFootprint: { count: 1, totalKb: 2_200_000, largestKb: 2_200_000 },
  webKitGpuFootprint: { count: 1, totalKb: 10_000, largestKb: 10_000 },
  webKitNetworkingFootprint: { count: 1, totalKb: 5_000, largestKb: 5_000 },
  footprintAgeMs: 0,
  footprintDurationMs: 100,
};

function tab(patch: Partial<ProjectFileTab> = {}): ProjectFileTab {
  return {
    id: "project:/notes.md",
    path: "/notes.md",
    name: "notes.md",
    content: "",
    savedContent: "",
    isDirty: false,
    language: "markdown",
    isMarkdown: true,
    isImage: false,
    imageUrl: null,
    isReadOnly: false,
    kind: "project-file",
    ...patch,
  };
}

describe("classifyWebContentMemoryPressure", () => {
  it("allows restart when WebContent footprint is high and app state is safe", () => {
    const pressure = classifyWebContentMemoryPressure({
      snapshot: BASE_SNAPSHOT,
      piRpcSessions: {},
      registeredCockpitSessionIds: [],
      openTabs: [],
    });

    expect(pressure.level).toBe("high");
    expect(pressure.safeToRestart).toBe(true);
    expect(pressure.largestWebContentPid).toBe(42);
    expect(pressure.blockers).toEqual([]);
  });

  it("offers stale-child cleanup when only app-owned Pi children block an otherwise safe state", () => {
    const pressure = classifyWebContentMemoryPressure({
      snapshot: {
        ...BASE_SNAPSHOT,
        directPiChildren: { count: 1, totalRssKb: 40_000, largestRssKb: 40_000 },
      },
      piRpcSessions: {},
      registeredCockpitSessionIds: [],
      openTabs: [],
    });

    expect(pressure.safeToRestart).toBe(false);
    expect(pressure.stalePiChildCleanupCandidateCount).toBe(1);
    expect(pressure.blockers).toEqual([
      "1 stale or orphaned app-owned Pi child process awaiting cleanup",
    ]);
  });

  it("blocks restart for active sessions, displayed Pi tabs, live Pi children, and dirty tabs", () => {
    const pressure = classifyWebContentMemoryPressure({
      snapshot: {
        ...BASE_SNAPSHOT,
        directPiChildren: { count: 1, totalRssKb: 40_000, largestRssKb: 40_000 },
      },
      piRpcSessions: { one: { isConnected: true } },
      registeredCockpitSessionIds: [7],
      openTabs: [tab({ isDirty: true })],
    });

    expect(pressure.safeToRestart).toBe(false);
    expect(pressure.blockers).toEqual([
      "1 active AI session",
      "1 displayed Pi tab",
      "1 live Pi child process",
      "1 dirty editor tab",
    ]);
    expect(pressure.stalePiChildCleanupCandidateCount).toBe(0);
  });
});
