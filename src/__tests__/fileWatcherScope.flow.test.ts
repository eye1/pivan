import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { startFileWatcherScope } from "../app/events/fileWatcher";
import { createTestStore } from "./factories/store";
import { makeWorkspaceSummary } from "./factories/workspace";
import { makeTaskSummary } from "./factories/task";
import { makeGitDiffTab, makeProjectFileTab } from "./factories/tab";
import { workspaceLoaded, expandedPathsSet } from "../features/workspace/state/workspaceSlice";
import { gitDetailsOpened, gitDetailsClosed } from "../features/git/state/gitSlice";
import {
  sidebarViewChanged,
  filesSubtabChanged,
  notificationDismiss,
  sidebarHiddenSet,
  kanbanDetailOpened,
  kanbanDetailClosed,
} from "../store/slices/uiPrefsSlice";
import { tabOpened, userTabClosed } from "../features/editor/state/tabsSlice";
import { openFile, refreshOpenCleanTabsFromDisk } from "../features/editor/commands";
import { piRpcSessionRegistered, piRpcSessionUnregistered } from "../store/slices/harnessSlice";
import { cockpitContentLoaded } from "../store/slices/sessionsSlice";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const disposers: Array<() => void> = [];
async function settle() {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}
beforeEach(() => {
  vi.mocked(invoke).mockReset().mockResolvedValue(undefined);
});
afterEach(async () => {
  for (const dispose of disposers.splice(0)) dispose();
  await settle();
});
function fixture(connected = false) {
  const store = createTestStore();
  store.dispatch(workspaceLoaded(makeWorkspaceSummary()));
  const stop = startFileWatcherScope(
    store.getState,
    store.subscribe,
    connected ? store.dispatch : undefined,
  );
  disposers.push(stop);
  return { store, stop };
}
function lastInterests() {
  const calls = vi.mocked(invoke).mock.calls;
  return calls[calls.length - 1]?.[1];
}
it("watches a closed task's review while its Kanban details are open", async () => {
  const { store } = fixture();
  const task = makeTaskSummary({ statusText: "✅ Done" });
  store.dispatch(kanbanDetailOpened({ workspaceRoot: "/ws", taskPath: task.path }));
  await settle();
  expect(lastInterests()).toEqual({
    workspaceRoot: "/ws",
    interests: {
      gitLive: false,
      liveWorkspaceFiles: [`${task.path}/review.md`, `${task.path}/trace.md`],
    },
  });
  store.dispatch(kanbanDetailClosed());
  await settle();
  expect(lastInterests()).toEqual({
    workspaceRoot: "/ws",
    interests: { gitLive: false, liveWorkspaceFiles: [] },
  });
});

it("derives balanced shared Git ownership without Sources observation or UI intent effects", async () => {
  const { store } = fixture();
  await settle();
  expect(lastInterests()).toEqual({
    workspaceRoot: "/ws",
    interests: { gitLive: false, liveWorkspaceFiles: [] },
  });
  store.dispatch(sidebarViewChanged("project"));
  store.dispatch(filesSubtabChanged("sources"));
  await settle();
  expect(invoke).toHaveBeenCalledTimes(1);
  store.dispatch(gitDetailsOpened("kanban"));
  store.dispatch(gitDetailsOpened("cockpit"));
  await settle();
  expect(invoke).toHaveBeenCalledTimes(1);
  store.dispatch(gitDetailsClosed("kanban"));
  await settle();
  expect(invoke).toHaveBeenCalledTimes(1);
  store.dispatch(tabOpened(makeGitDiffTab()));
  store.dispatch(gitDetailsClosed("cockpit"));
  await settle();
  expect(invoke).toHaveBeenCalledTimes(2);
  store.dispatch(userTabClosed("git-diff:/src/file.ts"));
  await settle();
  expect(lastInterests()).toEqual({
    workspaceRoot: "/ws",
    interests: { gitLive: false, liveWorkspaceFiles: [] },
  });
  expect(store.getState().uiPrefs.filesSubtab).toBe("sources");
  expect(store.getState().sourceBrowser.catalog).toEqual([]);
});
it("retains only exact open Workspace scratch files, never external source tabs", async () => {
  const { store } = fixture();
  store.dispatch(
    tabOpened(makeProjectFileTab({ id: "scratch", path: "/ws/scratch.noindex/task/view.md" })),
  );
  store.dispatch(
    tabOpened(
      makeProjectFileTab({
        id: "source",
        path: "/repositories/repo/code.ts",
      }),
    ),
  );
  await settle();
  expect(lastInterests()).toEqual({
    workspaceRoot: "/ws",
    interests: { gitLive: false, liveWorkspaceFiles: ["/ws/scratch.noindex/task/view.md"] },
  });
  store.dispatch(userTabClosed("scratch"));
  await settle();
  expect(lastInterests()).toEqual({
    workspaceRoot: "/ws",
    interests: { gitLive: false, liveWorkspaceFiles: [] },
  });
});
it("watches a loaded epic-root trace but no other epic-root file", async () => {
  const { store } = fixture();
  const sessionTrace = (sessionId: number, tracePath: string) =>
    cockpitContentLoaded({
      sessionId,
      checklistPath: null,
      checklistContent: "",
      tracePath,
      traceContent: null,
      frictionPath: null,
      frictionContent: null,
      planPath: null,
      planContent: null,
    });
  store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 1, rpcSessionId: "epic" }));
  store.dispatch(sessionTrace(1, "/ws/epics/E0001-example/decisions.md"));
  store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 2, rpcSessionId: "other" }));
  store.dispatch(sessionTrace(2, "/ws/epics/E0001-example/notes.md"));
  await settle();
  expect(lastInterests()).toEqual({
    workspaceRoot: "/ws",
    interests: { gitLive: false, liveWorkspaceFiles: ["/ws/epics/E0001-example/decisions.md"] },
  });
});
it("watches readable recent closed friction and retires old interest after the last mark", async () => {
  const { store } = fixture();
  const path = "/ws/epics/E0001-example";
  const recent = new Date(Date.now() - 3_600_000).toISOString();
  const old = new Date(Date.now() - 4 * 24 * 3_600_000).toISOString();
  const task = makeTaskSummary({
    path: `${path}/T0001-recent`,
    statusText: "✅ Done",
    terminalAt: recent,
    unprocessedFrictionCount: 0,
  });
  const older = { ...task, path: `${path}/T0002-old`, terminalAt: old };
  const publishCount = (unprocessedFrictionCount: number) => {
    store.dispatch(
      workspaceLoaded(
        makeWorkspaceSummary({
          epics: [
            {
              id: "E0001",
              slug: "example",
              path,
              statusText: null,
              tasks: [
                task,
                { ...older, unprocessedFrictionCount },
                { ...task, path: `${path}/T0003-open`, statusText: "🟡 In progress" },
                { ...task, path: `${path}/T0004-absent`, unprocessedFrictionCount: null },
              ],
            },
          ],
        }),
      ),
    );
  };
  publishCount(1);
  await settle();
  expect(lastInterests()).toEqual({
    workspaceRoot: "/ws",
    interests: {
      gitLive: false,
      liveWorkspaceFiles: [`${task.path}/friction.md`, `${older.path}/friction.md`],
    },
  });

  publishCount(0);
  await settle();
  expect(lastInterests()).toEqual({
    workspaceRoot: "/ws",
    interests: { gitLive: false, liveWorkspaceFiles: [`${task.path}/friction.md`] },
  });

  store.dispatch(workspaceLoaded(makeWorkspaceSummary()));
  await settle();
  expect(lastInterests()).toEqual({
    workspaceRoot: "/ws",
    interests: { gitLive: false, liveWorkspaceFiles: [] },
  });
});

it("serializes admitted updates and discards obsolete A/B/A requests and stale cleanup", async () => {
  let finish!: () => void;
  vi.mocked(invoke).mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const { store, stop } = fixture();
  await settle();
  store.dispatch(sidebarViewChanged("diff"));
  store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/ws-b" })));
  store.dispatch(workspaceLoaded(makeWorkspaceSummary()));
  stop();
  const replacement = startFileWatcherScope(store.getState, store.subscribe);
  disposers.push(replacement);
  finish();
  await settle();
  expect(vi.mocked(invoke).mock.calls).toEqual([
    [
      "set_file_watcher_interests",
      { workspaceRoot: "/ws", interests: { gitLive: false, liveWorkspaceFiles: [] } },
    ],
    [
      "set_file_watcher_interests",
      { workspaceRoot: "/ws", interests: { gitLive: true, liveWorkspaceFiles: [] } },
    ],
  ]);
  stop();
  await settle();
  expect(invoke).toHaveBeenCalledTimes(2);
  replacement();
  await settle();
  expect(lastInterests()).toEqual({
    workspaceRoot: "/ws",
    interests: { gitLive: false, liveWorkspaceFiles: [] },
  });
});
it("bounds a rejected episode across 1,000 connected updates and dismissal, with lifecycle recovery", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.mocked(invoke).mockRejectedValue(new Error("registration failed"));
  const { store, stop } = fixture(true);
  await settle();
  for (let i = 0; i < 1000; i++) {
    store.dispatch(filesSubtabChanged(i % 2 ? "sources" : "workspace"));
    if (i % 100 === 0) await settle();
  }
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(store.getState().uiPrefs.notifications).toHaveLength(1);
  store.dispatch(notificationDismiss(`file-watcher:/ws`));
  await settle();
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(store.getState().uiPrefs.notifications).toHaveLength(0);
  vi.mocked(invoke).mockResolvedValue(undefined);
  store.dispatch(sidebarViewChanged("diff"));
  await settle();
  expect(invoke).toHaveBeenCalledTimes(2);
  stop();
  const replacement = startFileWatcherScope(store.getState, store.subscribe, store.dispatch);
  disposers.push(replacement);
  await settle();
  expect(invoke).toHaveBeenCalledTimes(3);
  error.mockRestore();
});

it("does not publish an older same-root rejection after a newer desired scope", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  let reject!: (error: Error) => void;
  vi.mocked(invoke).mockImplementationOnce(
    () =>
      new Promise((_resolve, fail) => {
        reject = fail;
      }),
  );
  const { store } = fixture(true);
  await settle();
  store.dispatch(sidebarViewChanged("diff"));
  reject(new Error("obsolete failure"));
  await settle();
  expect(store.getState().uiPrefs.notifications).toHaveLength(0);
  expect(lastInterests()).toEqual({
    workspaceRoot: "/ws",
    interests: { gitLive: true, liveWorkspaceFiles: [] },
  });
  error.mockRestore();
});

it.each(["source-worktree", "source-worktrees/assessment-workflow"])(
  "opens a %s alias through real document commands without misleading observation errors",
  async (alias) => {
    const path = `/ws/scratch.noindex/E0009/T0008/${alias}/local-code-word.md`;
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      if (command === "read_workspace_file")
        return (args as { path: string }).path === path
          ? "harmless alias preview"
          : "fresh scratch";
      if (command === "set_file_watcher_interests")
        return { previewOnlyFiles: [path], rejectedWorkspaceFiles: [] };
      throw new Error(`Unexpected command ${command}`);
    });
    const { store } = fixture(true);
    await store.dispatch(openFile({ path, source: "project" }));
    await store.dispatch(openFile({ path, source: "project" }));
    await settle();
    expect(Object.values(store.getState().tabs.byId)).toEqual([
      expect.objectContaining({ path, content: "harmless alias preview" }),
    ]);
    expect(store.getState().uiPrefs.notifications).toHaveLength(0);
    const scopeCalls = vi
      .mocked(invoke)
      .mock.calls.filter(([command]) => command === "set_file_watcher_interests").length;
    for (let i = 0; i < 1000; i++)
      store.dispatch(filesSubtabChanged(i % 2 ? "sources" : "workspace"));
    await settle();
    expect(
      vi.mocked(invoke).mock.calls.filter(([command]) => command === "set_file_watcher_interests"),
    ).toHaveLength(scopeCalls);
    const scratch = "/ws/scratch.noindex/E0009/T0008/real.md";
    store.dispatch(
      tabOpened(
        makeProjectFileTab({ id: "real", path: scratch, content: "old", savedContent: "old" }),
      ),
    );
    await store.dispatch(refreshOpenCleanTabsFromDisk(scratch));
    expect(store.getState().tabs.byId.real.content).toBe("fresh scratch");
  },
);

it("reports rejected candidates once while retaining meaningful changed-scope reconciliation", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.mocked(invoke).mockResolvedValue({
    previewOnlyFiles: [],
    rejectedWorkspaceFiles: ["unsafe alias: rejected"],
  });
  const { store } = fixture(true);
  await settle();
  expect(store.getState().uiPrefs.notifications).toHaveLength(1);
  store.dispatch(notificationDismiss("file-watcher:/ws"));
  await settle();
  expect(invoke).toHaveBeenCalledTimes(1);
  vi.mocked(invoke).mockResolvedValue({ previewOnlyFiles: [], rejectedWorkspaceFiles: [] });
  store.dispatch(sidebarViewChanged("diff"));
  await settle();
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(store.getState().uiPrefs.notifications).toHaveLength(0);
  error.mockRestore();
});

it("discards an obsolete rejection after A/B/A scope changes", async () => {
  let reject!: (error: Error) => void;
  vi.mocked(invoke).mockImplementationOnce(
    () =>
      new Promise((_resolve, fail) => {
        reject = fail;
      }),
  );
  const { store } = fixture(true);
  await settle();
  store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/ws-b" })));
  store.dispatch(workspaceLoaded(makeWorkspaceSummary()));
  reject(new Error("old A"));
  await settle();
  expect(store.getState().uiPrefs.notifications).toHaveLength(0);
  expect(invoke).toHaveBeenCalledTimes(2);
});

it("registers visible shallow scratch interest before its gap-closing read, and retires browsing without losing tabs", async () => {
  const { store } = fixture(true);
  await settle();
  store.dispatch(
    tabOpened(makeProjectFileTab({ id: "open", path: "/ws/scratch.noindex/a/open.md" })),
  );
  store.dispatch(sidebarViewChanged("project"));
  store.dispatch(filesSubtabChanged("workspace"));
  store.dispatch(sidebarHiddenSet(false));
  await settle();
  vi.mocked(invoke).mockClear();
  let finish!: () => void;
  vi.mocked(invoke)
    .mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValue([]);
  store.dispatch(
    expandedPathsSet([
      "/ws/scratch.noindex",
      "/ws/scratch.noindex/a",
      "/ws/scratch.noindex/collapsed/remembered",
    ]),
  );
  await settle();
  expect(vi.mocked(invoke).mock.calls).toEqual([
    [
      "set_file_watcher_interests",
      {
        workspaceRoot: "/ws",
        interests: {
          gitLive: false,
          liveWorkspaceFiles: ["/ws/scratch.noindex/a/open.md"],
          shallowWorkspaceDirectories: ["/ws/scratch.noindex", "/ws/scratch.noindex/a"],
        },
      },
    ],
  ]);
  finish();
  await settle();
  expect(
    vi
      .mocked(invoke)
      .mock.calls.slice(1)
      .map((call) => call[1]),
  ).toEqual([
    { path: "/ws/scratch.noindex", physicalOnly: true },
    { path: "/ws/scratch.noindex/a", physicalOnly: true },
  ]);
  store.dispatch(sidebarHiddenSet(true));
  await settle();
  expect(lastInterests()).toEqual({
    workspaceRoot: "/ws",
    interests: { gitLive: false, liveWorkspaceFiles: ["/ws/scratch.noindex/a/open.md"] },
  });
});

it("rereads re-registered A/B/A directories even when their lexical names match an older generation", async () => {
  vi.mocked(invoke).mockResolvedValue([]);
  const { store } = fixture(true);
  store.dispatch(sidebarViewChanged("project"));
  store.dispatch(filesSubtabChanged("workspace"));
  store.dispatch(sidebarHiddenSet(false));
  store.dispatch(expandedPathsSet(["/ws/scratch.noindex"]));
  await settle();
  expect(
    vi.mocked(invoke).mock.calls.filter((call) => call[0] === "read_workspace_directory"),
  ).toHaveLength(1);
  vi.mocked(invoke).mockClear();
  store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/ws-b" })));
  store.dispatch(workspaceLoaded(makeWorkspaceSummary()));
  store.dispatch(expandedPathsSet(["/ws/scratch.noindex"]));
  await settle();
  expect(
    vi.mocked(invoke).mock.calls.filter((call) => call[0] === "read_workspace_directory"),
  ).toEqual([["read_workspace_directory", { path: "/ws/scratch.noindex", physicalOnly: true }]]);
});

it("keeps a gap-closing read alive across unrelated Git interest changes", async () => {
  let finish!: (entries: []) => void;
  vi.mocked(invoke).mockImplementation(async (command) =>
    command === "read_workspace_directory"
      ? new Promise<[]>((resolve) => {
          finish = resolve;
        })
      : undefined,
  );
  const { store } = fixture(true);
  store.dispatch(sidebarViewChanged("project"));
  store.dispatch(filesSubtabChanged("workspace"));
  store.dispatch(sidebarHiddenSet(false));
  store.dispatch(expandedPathsSet(["/ws/scratch.noindex"]));
  await settle();
  store.dispatch(tabOpened(makeGitDiffTab()));
  await settle();
  finish([]);
  await settle();
  expect(store.getState().workspace.directoryEntries["/ws/scratch.noindex"]).toEqual([]);
  expect(
    vi.mocked(invoke).mock.calls.filter((call) => call[0] === "read_workspace_directory"),
  ).toHaveLength(1);
});

it("rereads after a visibility gap even if the native hide update was superseded", async () => {
  vi.mocked(invoke).mockResolvedValue([]);
  const { store } = fixture(true);
  store.dispatch(sidebarViewChanged("project"));
  store.dispatch(filesSubtabChanged("workspace"));
  store.dispatch(sidebarHiddenSet(false));
  store.dispatch(expandedPathsSet(["/ws/scratch.noindex"]));
  await settle();
  vi.mocked(invoke).mockClear();
  store.dispatch(sidebarHiddenSet(true));
  store.dispatch(sidebarHiddenSet(false));
  await settle();
  expect(
    vi.mocked(invoke).mock.calls.filter((call) => call[0] === "read_workspace_directory"),
  ).toEqual([["read_workspace_directory", { path: "/ws/scratch.noindex", physicalOnly: true }]]);
});

it("does not read an obsolete newly registered directory after collapse", async () => {
  const { store } = fixture(true);
  await settle();
  store.dispatch(sidebarViewChanged("project"));
  store.dispatch(filesSubtabChanged("workspace"));
  store.dispatch(sidebarHiddenSet(false));
  await settle();
  vi.mocked(invoke).mockClear();
  let finish!: () => void;
  vi.mocked(invoke)
    .mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValue(undefined);
  store.dispatch(expandedPathsSet(["/ws/scratch.noindex"]));
  await settle();
  store.dispatch(expandedPathsSet([]));
  finish();
  await settle();
  expect(
    vi.mocked(invoke).mock.calls.every((call) => call[0] === "set_file_watcher_interests"),
  ).toBe(true);
});

it("retains a failed control result, then reconciles on a new state observation", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.mocked(invoke).mockRejectedValueOnce(new Error("registration failed"));
  const { store } = fixture();
  await settle();
  expect(error).toHaveBeenCalledWith("File watcher scope update failed", expect.any(Error));
  store.dispatch(sidebarViewChanged("diff"));
  await settle();
  expect(lastInterests()).toEqual({
    workspaceRoot: "/ws",
    interests: { gitLive: true, liveWorkspaceFiles: [] },
  });
  error.mockRestore();
});

it("keeps open task-folder tabs and loaded Cockpit artifacts live without unrelated paths", async () => {
  const { store } = fixture();
  await settle();
  const task = "/ws/epics/E0001-demo/T0001-done";
  store.dispatch(
    tabOpened(makeProjectFileTab({ id: `project-file:${task}/plan.md`, path: `${task}/plan.md` })),
  );
  store.dispatch(
    tabOpened(makeProjectFileTab({ id: "project-file:/ws/README.md", path: "/ws/README.md" })),
  );
  store.dispatch(
    tabOpened(makeProjectFileTab({ id: "project-file:/elsewhere/x.md", path: "/elsewhere/x.md" })),
  );
  store.dispatch(piRpcSessionRegistered(7));
  store.dispatch(
    cockpitContentLoaded({
      sessionId: 7,
      checklistPath: `${task}/checklist.md`,
      checklistContent: "",
      tracePath: `${task}/trace.md`,
      traceContent: null,
      frictionPath: null,
      frictionContent: null,
      planPath: `${task}/plan.md`,
      planContent: null,
      techSpecPath: `${task}/tech-spec.md`,
      techSpecContent: null,
    }),
  );
  await settle();
  expect(lastInterests()).toEqual({
    workspaceRoot: "/ws",
    interests: {
      gitLive: false,
      liveWorkspaceFiles: [
        `${task}/checklist.md`,
        `${task}/plan.md`,
        `${task}/tech-spec.md`,
        `${task}/trace.md`,
      ],
    },
  });
  store.dispatch(piRpcSessionUnregistered(7));
  store.dispatch(userTabClosed(`project-file:${task}/plan.md`));
  await settle();
  expect(lastInterests()).toEqual({
    workspaceRoot: "/ws",
    interests: { gitLive: false, liveWorkspaceFiles: [] },
  });
});
