import { describe, expect, it } from "vitest";
import { classifyWebContentMemoryPressure } from "../features/preferences/domain/webContentMemoryPressure";
import type { OpenTab } from "../shared/editorTabs";
type ProjectFileTab = Extract<OpenTab, { kind: "project-file" }>;
import { memorySnapshot } from "./factories/memorySnapshot";

const BASE_SNAPSHOT = memorySnapshot({
  webContentCount: 2,
  webContentFootprint: { count: 2, totalKb: 2_200_000, largestKb: 2_000_000 },
  processes: {
    webContent: [
      {
        pid: 41,
        ppid: 1,
        footprintKb: 200_000,
        processIdentity: "41:1",
        elapsedSeconds: 60,
        stat: "S",
        commandBasename: "WebContent",
      },
      {
        pid: 42,
        ppid: 1,
        footprintKb: 2_000_000,
        processIdentity: "42:1",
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
});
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
const idle = { piRpcSessions: {}, registeredCockpitSessionIds: [], openTabs: [] };

describe("classifyWebContentMemoryPressure", () => {
  it("ranks only verified physical footprints without weakening restart blockers", () => {
    const pressure = classifyWebContentMemoryPressure({ snapshot: BASE_SNAPSHOT, ...idle });
    expect(pressure.level).toBe("high");
    expect(pressure.safeToRestart).toBe(true);
    expect(pressure.largestWebContentPid).toBe(42);
    expect(pressure.blockers).toEqual([]);
    expect(JSON.stringify(pressure)).not.toMatch(/rss/i);
  });
  it("does not rank or classify unavailable or partial footprint", () => {
    for (const patch of [
      { attributionStatus: "unavailable" },
      { webContentCount: 3 },
      { primaryFootprintStatus: "unavailable" },
    ]) {
      const pressure = classifyWebContentMemoryPressure({
        snapshot: { ...BASE_SNAPSHOT, ...patch },
        ...idle,
      });
      expect(pressure.webContentFootprintKb).toBeNull();
      expect(pressure.largestWebContentPid).toBeNull();
    }
  });
  it("offers stale-child cleanup when only app-owned Pi children block an otherwise safe state", () => {
    const pressure = classifyWebContentMemoryPressure({
      snapshot: { ...BASE_SNAPSHOT, directPiChildren: { count: 1 } },
      ...idle,
    });
    expect(pressure.safeToRestart).toBe(false);
    expect(pressure.stalePiChildCleanupCandidateCount).toBe(1);
    expect(pressure.blockers).toEqual([
      "1 stale or orphaned app-owned Pi child process awaiting cleanup",
    ]);
  });
  it.each([{ isConnected: true }, { isRunning: true }, { activeQuestion: { message: "Pending" } }])(
    "blocks cleanup and restart for each active work signal: %j",
    (session) => {
      const pressure = classifyWebContentMemoryPressure({
        ...idle,
        snapshot: { ...BASE_SNAPSHOT, directPiChildren: { count: 1 } },
        piRpcSessions: { one: session },
      });
      expect(pressure.safeToRestart).toBe(false);
      expect(pressure.stalePiChildCleanupCandidateCount).toBe(0);
    },
  );
  it("blocks restart for active sessions, displayed Pi tabs, live Pi children, and dirty tabs", () => {
    const pressure = classifyWebContentMemoryPressure({
      snapshot: { ...BASE_SNAPSHOT, directPiChildren: { count: 1 } },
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
