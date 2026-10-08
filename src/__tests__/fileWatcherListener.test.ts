import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  startFileWatcherListener,
  syncNativeGitStartupForWorkspaceRoot,
} from "../app/events/fileWatcher";
import { gitSyncPathsMarked } from "../features/git/state/gitSlice";

const {
  handlers,
  unlisten,
  mockLoadAllGitStatus,
  mockLoadDiff,
  mockRunHarnessGitCleanup,
  mockRefreshLiveCockpitContent,
  mockProcessTaskActivated,
  mockStartScheduledHarnessGitRefresh,
  mockStopScheduledHarnessGitRefresh,
  mockRequestStaleDevProcessCleanup,
  mockResetStaleDevProcessCleanupScheduler,
  mockRecordLocalCiHistoryError,
  mockRequestCiMonitorRun,
  mockRefreshOpenCleanTabs,
  mockRefreshWorkspaceSummary,
  mockEnsureDirectoryLoaded,
} = vi.hoisted(() => ({
  handlers: {} as Record<
    string,
    ((event: { payload: { path: string; kind: string } }) => void) | undefined
  >,
  unlisten: vi.fn(),
  mockLoadAllGitStatus: vi.fn((payload) => ({ type: "git/loadAllStatus", payload })),
  mockLoadDiff: vi.fn((payload) => ({ type: "git/loadDiff", payload })),
  mockRunHarnessGitCleanup: vi.fn((payload) => ({
    type: "git/runHarnessCleanup",
    payload,
  })),
  mockRefreshLiveCockpitContent: vi.fn((payload) => ({
    type: "harness/refreshCockpitIfTouched",
    payload,
  })),
  mockProcessTaskActivated: vi.fn((payload) => ({
    type: "harness/processTaskActivatedForLivePiRpcSession",
    payload,
  })),
  mockStartScheduledHarnessGitRefresh: vi.fn(),
  mockStopScheduledHarnessGitRefresh: vi.fn(),
  mockRequestStaleDevProcessCleanup: vi.fn(() => Promise.resolve()),
  mockResetStaleDevProcessCleanupScheduler: vi.fn(),
  mockRecordLocalCiHistoryError: vi.fn(() => Promise.resolve()),
  mockRequestCiMonitorRun: vi.fn(() => Promise.resolve()),
  mockRefreshOpenCleanTabs: vi.fn((payload) => ({ type: "tabs/refreshOpenClean", payload })),
  mockRefreshWorkspaceSummary: vi.fn(() => ({ type: "workspace/refreshSummary" })),
  mockEnsureDirectoryLoaded: vi.fn((payload) => ({
    type: "workspace/ensureDirectoryLoaded",
    payload,
  })),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(
    async (eventName: string, cb: (event: { payload: { path: string; kind: string } }) => void) => {
      handlers[eventName] = cb;
      return unlisten;
    },
  ),
}));

vi.mock("../features/editor/saveEcho", () => ({
  wasRecentlySaved: () => false,
}));

vi.mock("../services/ciMonitor", () => ({
  recordLocalCiHistoryError: (...args: unknown[]) =>
    (mockRecordLocalCiHistoryError as (...values: unknown[]) => unknown)(...args),
  requestCiMonitorRun: () => mockRequestCiMonitorRun(),
}));

vi.mock("../features/editor/commands", () => ({
  refreshOpenCleanTabsFromDisk: (payload: unknown) => mockRefreshOpenCleanTabs(payload),
}));

vi.mock("../features/workspace/state/workspaceThunks", () => ({
  refreshWorkspaceSummary: () => mockRefreshWorkspaceSummary(),
  ensureDirectoryLoaded: (payload: unknown) => mockEnsureDirectoryLoaded(payload),
}));

vi.mock("../features/git/state/gitThunks", () => ({
  loadAllGitStatus: (payload: unknown) => mockLoadAllGitStatus(payload),
  loadDiff: (payload: unknown) => mockLoadDiff(payload),
  runHarnessGitCleanup: (payload: unknown) => mockRunHarnessGitCleanup(payload),
}));

vi.mock("../features/git/state/harnessGitRefreshScheduler", () => ({
  startScheduledHarnessGitRefresh: (...args: unknown[]) =>
    mockStartScheduledHarnessGitRefresh(...args),
  stopScheduledHarnessGitRefresh: () => mockStopScheduledHarnessGitRefresh(),
}));

vi.mock("../store/staleDevProcessCleanupScheduler", () => ({
  requestStaleDevProcessCleanup: (...args: unknown[]) =>
    (mockRequestStaleDevProcessCleanup as (...values: unknown[]) => unknown)(...args),
  resetStaleDevProcessCleanupScheduler: () => mockResetStaleDevProcessCleanupScheduler(),
}));

vi.mock("../store/thunks/harnessThunks", () => ({
  refreshCockpitContentForTouchedFiles: (payload: unknown) =>
    mockRefreshLiveCockpitContent(payload),
  processTaskActivatedForLivePiRpcSession: (payload: unknown) => mockProcessTaskActivated(payload),
}));

import { autoSyncFixture } from "./factories/workspaceAutoSync";

function state(overrides: Record<string, unknown> = {}) {
  const root =
    (overrides.workspace as { summary?: { root: string } } | undefined)?.summary?.root ?? "/ws";
  return {
    uiPrefs: { workspaceAutoSync: autoSyncFixture(root) },
    tabs: { byId: {} },
    workspace: { summary: { root: "/ws", epics: [], repos: [] }, expandedPaths: [] },
    harness: { liveCockpitSessionId: null, piRpcSessionIds: [] },
    sessions: { byId: {} },
    git: { selectedDiffPath: null },
    ...overrides,
  } as never;
}

describe("fileWatcherListener pending git sync tracking", () => {
  beforeEach(() => {
    vi.stubEnv("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "1");
    vi.useFakeTimers();
    vi.clearAllMocks();
    Object.keys(handlers).forEach((key) => delete handlers[key]);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("cancels live Off queues, restarts On once and preserves read-only watcher refresh", async () => {
    let enabled = false;
    const getState = () =>
      state({ uiPrefs: { workspaceAutoSync: autoSyncFixture("/ws", enabled) } });
    const dispatch = vi.fn();
    const stop = await startFileWatcherListener(dispatch as never, getState);
    expect(mockStartScheduledHarnessGitRefresh).not.toHaveBeenCalled();
    handlers["file-changed"]?.({ payload: { path: "/ws/README.md", kind: "modified" } });
    await vi.advanceTimersByTimeAsync(60);
    expect(mockRefreshWorkspaceSummary).toHaveBeenCalled();
    expect(mockRunHarnessGitCleanup).not.toHaveBeenCalled();
    enabled = true;
    syncNativeGitStartupForWorkspaceRoot(dispatch as never, getState, "/ws");
    syncNativeGitStartupForWorkspaceRoot(dispatch as never, getState, "/ws");
    expect(mockStartScheduledHarnessGitRefresh).toHaveBeenCalledTimes(1);
    handlers["file-changed"]?.({ payload: { path: "/ws/README.md", kind: "modified" } });
    enabled = false;
    syncNativeGitStartupForWorkspaceRoot(dispatch as never, getState, "/ws");
    await vi.advanceTimersByTimeAsync(5000);
    // The event while On was admitted immediately; Off cancels only queued work.
    expect(mockRunHarnessGitCleanup).toHaveBeenCalledTimes(1);
    expect(dispatch.mock.calls.some(([action]) => action.type === gitSyncPathsMarked.type)).toBe(
      false,
    );
    enabled = true;
    syncNativeGitStartupForWorkspaceRoot(dispatch as never, getState, "/ws");
    await vi.advanceTimersByTimeAsync(5000);
    expect(mockRunHarnessGitCleanup).toHaveBeenCalledTimes(2);
    stop();
  });

  it("does not publish pending paths queued for a previous workspace", async () => {
    let root = "/ws";
    const getState = () =>
      state({ workspace: { summary: { root, epics: [], repos: [] }, expandedPaths: [] } });
    const dispatch = vi.fn();
    const stop = await startFileWatcherListener(dispatch as never, getState);
    handlers["file-changed"]?.({ payload: { path: "/ws/README.md", kind: "modified" } });
    root = "/ws-b";
    syncNativeGitStartupForWorkspaceRoot(dispatch as never, getState, root);
    await vi.advanceTimersByTimeAsync(60);
    expect(dispatch.mock.calls.some(([action]) => action.type === gitSyncPathsMarked.type)).toBe(
      false,
    );
    stop();
  });

  it("cancels queued frontend work when its listener is disposed", async () => {
    vi.stubEnv("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "");
    const dispatch = vi.fn();
    const stop = await startFileWatcherListener(dispatch as never, state);
    handlers["file-changed"]?.({ payload: { path: "/ws/README.md", kind: "modified" } });
    stop();
    dispatch.mockClear();
    await vi.advanceTimersByTimeAsync(1600);
    expect(dispatch).not.toHaveBeenCalled();
    expect(mockRequestCiMonitorRun).not.toHaveBeenCalled();
  });

  it("isolates a stale disposer from replacement subscriptions and refreshes", async () => {
    vi.stubEnv("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "");
    const dispatch = vi.fn();
    const stopFirst = await startFileWatcherListener(dispatch as never, state);
    const oldCallback = handlers["file-changed"];
    const stopSecond = await startFileWatcherListener(dispatch as never, state);
    unlisten.mockClear();
    stopFirst();
    oldCallback?.({ payload: { path: "/ws/README.md", kind: "modified" } });
    await vi.advanceTimersByTimeAsync(60);
    expect(dispatch).not.toHaveBeenCalled();
    expect(unlisten).not.toHaveBeenCalled();
    handlers["file-changed"]?.({ payload: { path: "/ws/README.md", kind: "modified" } });
    await vi.advanceTimersByTimeAsync(60);
    expect(mockRefreshWorkspaceSummary).toHaveBeenCalledTimes(1);
    stopSecond();
    expect(unlisten).toHaveBeenCalledTimes(4);
  });

  it("serializes concurrent starts and retains only the final instance", async () => {
    vi.stubEnv("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "");
    const dispatch = vi.fn();
    const stops = await Promise.all([
      startFileWatcherListener(dispatch as never, state),
      startFileWatcherListener(dispatch as never, state),
      startFileWatcherListener(dispatch as never, state),
    ]);
    unlisten.mockClear();
    stops[0]();
    stops[1]();
    expect(unlisten).not.toHaveBeenCalled();
    handlers["file-changed"]?.({ payload: { path: "/ws/README.md", kind: "modified" } });
    await vi.advanceTimersByTimeAsync(60);
    expect(mockRefreshWorkspaceSummary).toHaveBeenCalledTimes(1);
    stops[2]();
    expect(unlisten).toHaveBeenCalledTimes(4);
  });

  it("reports current native observer failure without stale-workspace notifications", async () => {
    const dispatch = vi.fn();
    const stop = await startFileWatcherListener(dispatch as never, state);
    handlers["file-watcher-failed"]?.({
      payload: { path: "/obsolete", kind: "failed registration" },
    });
    expect(dispatch).not.toHaveBeenCalled();
    handlers["file-watcher-failed"]?.({ payload: { path: "/ws", kind: "failed registration" } });
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "uiPrefs/notificationPush",
        payload: expect.objectContaining({
          type: "error",
          message: expect.stringContaining("failed registration"),
        }),
      }),
    );
    stop();
  });

  it("marks watcher-observed workspace files as pending native git sync paths", async () => {
    const dispatch = vi.fn();
    const stop = await startFileWatcherListener(dispatch as never, state);

    handlers["file-changed"]?.({ payload: { path: "/ws/README.md", kind: "modified" } });
    handlers["file-changed"]?.({ payload: { path: "/ws/README.md", kind: "modified" } });
    await vi.advanceTimersByTimeAsync(60);

    expect(dispatch).toHaveBeenCalledWith(gitSyncPathsMarked(["/ws/README.md"]));
    expect(
      dispatch.mock.calls.filter(([action]) => action.type === gitSyncPathsMarked.type),
    ).toHaveLength(1);
    stop();
  });

  it("batches a watcher burst into one pending native git sync action", async () => {
    const dispatch = vi.fn();
    const stop = await startFileWatcherListener(dispatch as never, state);

    handlers["file-changed"]?.({ payload: { path: "/ws/README.md", kind: "modified" } });
    handlers["file-changed"]?.({ payload: { path: "/ws/checklist.md", kind: "modified" } });
    handlers["file-changed"]?.({ payload: { path: "/ws/trace.md", kind: "modified" } });
    await vi.advanceTimersByTimeAsync(60);

    const pendingActions = dispatch.mock.calls
      .map(([action]) => action)
      .filter((action) => action.type === gitSyncPathsMarked.type);
    expect(pendingActions).toHaveLength(1);
    expect(pendingActions[0]).toEqual(
      gitSyncPathsMarked(["/ws/README.md", "/ws/checklist.md", "/ws/trace.md"]),
    );
    stop();
  });

  it("keeps a large watcher burst to one batched action instead of per-path actions", async () => {
    const dispatch = vi.fn();
    const stop = await startFileWatcherListener(dispatch as never, state);
    const paths = Array.from({ length: 1000 }, (_, index) => `/ws/file-${index}.md`);

    for (const path of paths) {
      handlers["file-changed"]?.({ payload: { path, kind: "modified" } });
    }
    await vi.advanceTimersByTimeAsync(60);

    const pendingActions = dispatch.mock.calls
      .map(([action]) => action)
      .filter((action) => action.type === gitSyncPathsMarked.type);
    expect(pendingActions).toHaveLength(1);
    expect(pendingActions[0]).toEqual(gitSyncPathsMarked(paths));
    expect(dispatch.mock.calls.some(([action]) => action.type === "git/gitSyncPathMarked")).toBe(
      false,
    );
    stop();
  });

  it("coalesces local harness check requests for relevant workspace files", async () => {
    const dispatch = vi.fn();
    const stop = await startFileWatcherListener(dispatch as never, state);

    handlers["file-changed"]?.({ payload: { path: "/ws/README.md", kind: "modified" } });
    handlers["file-changed"]?.({
      payload: { path: "/ws/pivan-harness script-tests", kind: "modified" },
    });
    handlers["file-changed"]?.({
      payload: { path: "/ws/repos/repohub-gui/src/App.tsx", kind: "modified" },
    });
    await vi.advanceTimersByTimeAsync(1000);
    expect(mockRequestCiMonitorRun).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(600);
    expect(mockRequestCiMonitorRun).toHaveBeenCalledTimes(1);
    stop();
  });

  it("records each coalesced local harness scheduler request failure", async () => {
    mockRequestCiMonitorRun.mockRejectedValueOnce(new Error("scheduler is not running"));
    const dispatch = vi.fn();
    const stop = await startFileWatcherListener(dispatch as never, state);

    handlers["file-changed"]?.({ payload: { path: "/ws/README.md", kind: "modified" } });
    await vi.advanceTimersByTimeAsync(1600);

    expect(mockRequestCiMonitorRun).toHaveBeenCalledTimes(1);
    expect(mockRecordLocalCiHistoryError).toHaveBeenCalledTimes(1);
    expect(mockRecordLocalCiHistoryError).toHaveBeenCalledWith({
      workspaceRoot: "/ws",
      monitorStage: "scheduler-request",
      summary: "Local harness check scheduler request failed",
      error: "scheduler is not running",
    });
    stop();
  });

  it("does not mark pending native git sync paths by default in dev builds", async () => {
    vi.stubEnv("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "");
    const dispatch = vi.fn();
    const stop = await startFileWatcherListener(dispatch as never, state);

    handlers["file-changed"]?.({ payload: { path: "/ws/README.md", kind: "modified" } });
    await vi.advanceTimersByTimeAsync(60);
    await vi.advanceTimersByTimeAsync(1000);

    expect(dispatch.mock.calls.some(([action]) => action.type === gitSyncPathsMarked.type)).toBe(
      false,
    );
    expect(mockRunHarnessGitCleanup).not.toHaveBeenCalled();
    expect(mockStartScheduledHarnessGitRefresh).not.toHaveBeenCalled();
    stop();
  });

  it("runs harness cleanup at startup to sweep already-dirty operational files", async () => {
    const dispatch = vi.fn();
    const stop = await startFileWatcherListener(dispatch as never, state);

    expect(mockRunHarnessGitCleanup).not.toHaveBeenCalled();
    expect(mockRequestStaleDevProcessCleanup).toHaveBeenCalledWith(dispatch, "/ws", {
      bypassCooldown: true,
      reason: "startup",
    });

    await vi.advanceTimersByTimeAsync(1000);

    expect(mockRunHarnessGitCleanup).toHaveBeenCalledWith({
      reasonPath: "/ws",
      request: autoSyncFixture("/ws").value,
    });
    expect(dispatch).toHaveBeenCalledWith({
      type: "git/runHarnessCleanup",
      payload: { reasonPath: "/ws", request: autoSyncFixture("/ws").value },
    });
    stop();
  });

  it("does not run startup harness cleanup when no workspace is selected yet", async () => {
    const dispatch = vi.fn();
    const noWorkspaceState = () => state({ workspace: { summary: null, expandedPaths: [] } });
    const stop = await startFileWatcherListener(dispatch as never, noWorkspaceState);

    await vi.advanceTimersByTimeAsync(1000);

    expect(mockRunHarnessGitCleanup).not.toHaveBeenCalled();
    expect(mockStartScheduledHarnessGitRefresh).not.toHaveBeenCalled();
    expect(mockRequestStaleDevProcessCleanup).not.toHaveBeenCalled();
    stop();
  });

  it("starts native-sync startup when a workspace root arrives after listener startup", async () => {
    const dispatch = vi.fn();
    const noWorkspaceState = () => state({ workspace: { summary: null, expandedPaths: [] } });
    const lateWorkspaceState = () =>
      state({
        workspace: { summary: { root: "/late-ws", epics: [], repos: [] }, expandedPaths: [] },
      });
    const stop = await startFileWatcherListener(dispatch as never, noWorkspaceState);

    syncNativeGitStartupForWorkspaceRoot(dispatch as never, lateWorkspaceState, "/late-ws");

    expect(mockRequestStaleDevProcessCleanup).toHaveBeenCalledWith(dispatch, "/late-ws", {
      bypassCooldown: true,
      reason: "startup",
    });
    expect(mockStartScheduledHarnessGitRefresh).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1000);
    expect(mockRunHarnessGitCleanup).toHaveBeenCalledWith({
      reasonPath: "/late-ws",
      request: autoSyncFixture("/late-ws").value,
    });
    expect(dispatch).toHaveBeenCalledWith({
      type: "git/runHarnessCleanup",
      payload: { reasonPath: "/late-ws", request: autoSyncFixture("/late-ws").value },
    });
    stop();
  });

  it("does not start native-sync startup for late roots when native sync is disabled", async () => {
    vi.stubEnv("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "");
    const dispatch = vi.fn();
    const noWorkspaceState = () => state({ workspace: { summary: null, expandedPaths: [] } });
    const lateWorkspaceState = () =>
      state({
        workspace: { summary: { root: "/late-ws", epics: [], repos: [] }, expandedPaths: [] },
      });
    const stop = await startFileWatcherListener(dispatch as never, noWorkspaceState);

    syncNativeGitStartupForWorkspaceRoot(dispatch as never, lateWorkspaceState, "/late-ws");
    await vi.advanceTimersByTimeAsync(1000);

    expect(mockRunHarnessGitCleanup).not.toHaveBeenCalled();
    expect(mockStartScheduledHarnessGitRefresh).not.toHaveBeenCalled();
    stop();
  });

  it("does not duplicate native-sync startup for repeated same-root lifecycle updates", async () => {
    const dispatch = vi.fn();
    const lateWorkspaceState = () =>
      state({
        workspace: { summary: { root: "/late-ws", epics: [], repos: [] }, expandedPaths: [] },
      });
    const stop = await startFileWatcherListener(dispatch as never, lateWorkspaceState);
    vi.clearAllMocks();

    syncNativeGitStartupForWorkspaceRoot(dispatch as never, lateWorkspaceState, "/late-ws");
    syncNativeGitStartupForWorkspaceRoot(dispatch as never, lateWorkspaceState, "/late-ws");
    await vi.advanceTimersByTimeAsync(1000);

    expect(mockRequestStaleDevProcessCleanup).not.toHaveBeenCalled();
    expect(mockStartScheduledHarnessGitRefresh).not.toHaveBeenCalled();
    expect(mockRunHarnessGitCleanup).toHaveBeenCalledTimes(1);
    expect(mockRunHarnessGitCleanup).toHaveBeenCalledWith({
      reasonPath: "/late-ws",
      request: autoSyncFixture("/late-ws").value,
    });
    stop();
  });

  it("restarts native-sync startup when the workspace root changes", async () => {
    const dispatch = vi.fn();
    const firstWorkspaceState = () =>
      state({ workspace: { summary: { root: "/ws-a", epics: [], repos: [] }, expandedPaths: [] } });
    const secondWorkspaceState = () =>
      state({ workspace: { summary: { root: "/ws-b", epics: [], repos: [] }, expandedPaths: [] } });
    const stop = await startFileWatcherListener(dispatch as never, firstWorkspaceState);
    vi.clearAllMocks();

    syncNativeGitStartupForWorkspaceRoot(dispatch as never, secondWorkspaceState, "/ws-b");

    expect(mockRequestStaleDevProcessCleanup).toHaveBeenCalledWith(dispatch, "/ws-b", {
      bypassCooldown: true,
      reason: "startup",
    });
    expect(mockStartScheduledHarnessGitRefresh).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(mockRunHarnessGitCleanup).toHaveBeenCalledWith({
      reasonPath: "/ws-b",
      request: autoSyncFixture("/ws-b").value,
    });
    stop();
  });

  it("runs harness cleanup opportunistically at most once per five-minute cooldown", async () => {
    const start = Date.now() + 10 * 60 * 1000;
    vi.setSystemTime(start);
    const dispatch = vi.fn();
    const stop = await startFileWatcherListener(dispatch as never, state);

    handlers["file-changed"]?.({ payload: { path: "/ws/README.md", kind: "modified" } });
    expect(mockRunHarnessGitCleanup).toHaveBeenCalledWith({
      reasonPath: "/ws/README.md",
      request: autoSyncFixture("/ws").value,
    });
    expect(dispatch).toHaveBeenCalledWith({
      type: "git/runHarnessCleanup",
      payload: { reasonPath: "/ws/README.md", request: autoSyncFixture("/ws").value },
    });

    vi.setSystemTime(start + 299_999);
    handlers["file-changed"]?.({
      payload: { path: "/ws/epics/E0007-demo/T0001-demo/trace.md", kind: "modified" },
    });
    expect(mockRunHarnessGitCleanup).toHaveBeenCalledTimes(1);

    vi.setSystemTime(start + 5 * 60 * 1000);
    handlers["file-changed"]?.({
      payload: { path: "/ws/epics/E0007-demo/T0001-demo/trace.md", kind: "modified" },
    });
    expect(mockRunHarnessGitCleanup).toHaveBeenCalledTimes(2);
    expect(mockRunHarnessGitCleanup).toHaveBeenLastCalledWith({
      reasonPath: "/ws/epics/E0007-demo/T0001-demo/trace.md",
      request: autoSyncFixture().value,
    });
    stop();
  });

  it("schedules a harness cleanup for the cooldown boundary after a harness file event", async () => {
    const start = Date.now() + 20 * 60 * 1000;
    vi.setSystemTime(start);
    const dispatch = vi.fn();
    const stop = await startFileWatcherListener(dispatch as never, state);

    handlers["file-changed"]?.({ payload: { path: "/ws/README.md", kind: "modified" } });
    expect(mockRunHarnessGitCleanup).toHaveBeenCalledTimes(1);

    vi.setSystemTime(start + 60_000);
    handlers["file-changed"]?.({
      payload: { path: "/ws/epics/E0007-demo/T0001-demo/checklist.md", kind: "modified" },
    });
    expect(mockRunHarnessGitCleanup).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(239_999);
    expect(mockRunHarnessGitCleanup).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(mockRunHarnessGitCleanup).toHaveBeenCalledTimes(2);
    expect(mockRunHarnessGitCleanup).toHaveBeenLastCalledWith({
      reasonPath: "/ws/epics/E0007-demo/T0001-demo/checklist.md",
      request: autoSyncFixture().value,
    });
    stop();
  });

  it("debounces git metadata events for 1000ms and refreshes status plus selected diff", async () => {
    const dispatch = vi.fn();
    const getState = () =>
      state({
        tabs: { byId: { diff: { id: "diff", kind: "git-diff", path: "/ws/README.md" } } },
        git: { selectedDiffPath: "/ws/README.md" },
      });
    const stop = await startFileWatcherListener(dispatch as never, getState);

    handlers["git-metadata-changed"]?.({ payload: { path: "/ws/.git/index", kind: "modified" } });
    handlers["git-metadata-changed"]?.({
      payload: { path: "/ws/repos/foo/.git/refs/heads/main", kind: "modified" },
    });
    await vi.advanceTimersByTimeAsync(999);
    expect(mockLoadAllGitStatus).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);

    expect(mockLoadAllGitStatus).toHaveBeenCalledTimes(1);
    expect(mockLoadAllGitStatus).toHaveBeenCalledWith({ background: true, throttle: true });
    expect(mockLoadDiff).toHaveBeenCalledWith({
      path: "/ws/README.md",
      openTabs: expect.any(Array),
    });
    expect(dispatch).toHaveBeenCalledWith({
      type: "git/loadAllStatus",
      payload: { background: true, throttle: true },
    });
    expect(dispatch).toHaveBeenCalledWith({
      type: "git/loadDiff",
      payload: { path: "/ws/README.md", openTabs: expect.any(Array) },
    });
    stop();
  });

  it("does not dispatch live cockpit refresh thunks for unrelated file changes", async () => {
    const dispatch = vi.fn();
    const getState = () =>
      state({
        harness: { liveCockpitSessionId: 7, piRpcSessionIds: [7] },
        sessions: {
          byId: {
            7: {
              cockpitChecklistPath: "/ws/epics/E0007-demo/T0001-demo/checklist.md",
              cockpitTracePath: "/ws/epics/E0007-demo/T0001-demo/trace.md",
              cockpitFrictionPath: "/ws/epics/E0007-demo/T0001-demo/friction.md",
              cockpitPlanPath: "/ws/epics/E0007-demo/T0001-demo/plan.md",
              cockpitTechSpecPath: "/ws/epics/E0007-demo/T0001-demo/tech-spec.md",
            },
          },
        },
      });
    const stop = await startFileWatcherListener(dispatch as never, getState);

    handlers["file-changed"]?.({ payload: { path: "/ws/README.md", kind: "modified" } });
    await vi.advanceTimersByTimeAsync(60);

    expect(mockRefreshLiveCockpitContent).not.toHaveBeenCalled();
    expect(
      dispatch.mock.calls.some(([action]) => action.type === "harness/refreshCockpitIfTouched"),
    ).toBe(false);
    stop();
  });

  it("coalesces live cockpit refresh only for the active checklist/trace/friction/plan/tech-spec paths", async () => {
    const dispatch = vi.fn();
    const checklistPath = "/ws/epics/E0007-demo/T0001-demo/checklist.md";
    const tracePath = "/ws/epics/E0007-demo/T0001-demo/trace.md";
    const frictionPath = "/ws/epics/E0007-demo/T0001-demo/friction.md";
    const planPath = "/ws/epics/E0007-demo/T0001-demo/plan.md";
    const techSpecPath = "/ws/epics/E0007-demo/T0001-demo/tech-spec.md";
    const getState = () =>
      state({
        harness: { liveCockpitSessionId: 7, piRpcSessionIds: [7] },
        sessions: {
          byId: {
            7: {
              cockpitChecklistPath: checklistPath,
              cockpitTracePath: tracePath,
              cockpitFrictionPath: frictionPath,
              cockpitPlanPath: planPath,
              cockpitTechSpecPath: techSpecPath,
            },
          },
        },
      });
    const stop = await startFileWatcherListener(dispatch as never, getState);

    handlers["file-changed"]?.({ payload: { path: checklistPath, kind: "modified" } });
    handlers["file-changed"]?.({ payload: { path: tracePath, kind: "modified" } });
    handlers["file-changed"]?.({ payload: { path: frictionPath, kind: "modified" } });
    handlers["file-changed"]?.({ payload: { path: planPath, kind: "modified" } });
    handlers["file-changed"]?.({ payload: { path: techSpecPath, kind: "modified" } });
    await vi.advanceTimersByTimeAsync(60);

    expect(mockRefreshLiveCockpitContent).toHaveBeenCalledWith({
      sessionId: 7,
      filePaths: [checklistPath, tracePath, frictionPath, planPath, techSpecPath],
    });
    expect(dispatch).toHaveBeenCalledWith({
      type: "harness/refreshCockpitIfTouched",
      payload: {
        sessionId: 7,
        filePaths: [checklistPath, tracePath, frictionPath, planPath, techSpecPath],
      },
    });
    expect(mockRefreshWorkspaceSummary).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(440);
    expect(mockRefreshWorkspaceSummary).toHaveBeenCalledTimes(1);
    stop();
  });

  it("refreshes a path-matched non-live guided Create session without retargeting the live session", async () => {
    const dispatch = vi.fn();
    const guidedChecklistPath = "/ws/epics/E0007-demo/T0002-guided/checklist.md";
    const getState = () =>
      state({
        harness: {
          liveCockpitSessionId: 7,
          piRpcSessionIds: [7, 8],
          piRpcSessionIdByCockpitId: {
            7: "ordinary-session",
            8: "guided-create-task-20260715-093000Z",
          },
          piRpcSessionLabelByCockpitId: {
            7: "Ordinary session",
            8: "Create task · bug fix · E0007",
          },
        },
        sessions: {
          byId: {
            7: {
              cockpitChecklistPath: "/ws/epics/E0007-demo/T0001-live/checklist.md",
            },
            8: { cockpitChecklistPath: guidedChecklistPath },
          },
        },
      });
    const stop = await startFileWatcherListener(dispatch as never, getState);

    handlers["file-changed"]?.({
      payload: { path: guidedChecklistPath, kind: "modified" },
    });
    await vi.advanceTimersByTimeAsync(60);

    expect(mockRefreshLiveCockpitContent).toHaveBeenCalledWith({
      sessionId: 8,
      filePaths: [guidedChecklistPath],
    });
    expect(mockRefreshLiveCockpitContent).not.toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: 7 }),
    );
    stop();
  });

  it("dispatches every touched open-tab path during one watcher burst", async () => {
    const dispatch = vi.fn();
    const pathA = "/ws/a.md";
    const pathB = "/ws/b.md";
    const getState = () =>
      state({
        tabs: {
          byId: {
            a: { id: "a", kind: "project-file", path: pathA },
            b: { id: "b", kind: "project-file", path: pathB },
          },
        },
      });
    const stop = await startFileWatcherListener(dispatch as never, getState);

    handlers["file-changed"]?.({ payload: { path: pathA, kind: "modified" } });
    handlers["file-changed"]?.({ payload: { path: pathB, kind: "modified" } });
    await vi.advanceTimersByTimeAsync(60);

    expect(mockRefreshOpenCleanTabs).toHaveBeenCalledWith(pathA);
    expect(mockRefreshOpenCleanTabs).toHaveBeenCalledWith(pathB);
    stop();
  });

  it("cannot starve live artifact refresh behind a sustained event stream", async () => {
    const dispatch = vi.fn();
    const checklistPath = "/ws/epics/E0007-demo/T0001-demo/checklist.md";
    const getState = () =>
      state({
        harness: { liveCockpitSessionId: 7, piRpcSessionIds: [7] },
        sessions: { byId: { 7: { cockpitChecklistPath: checklistPath } } },
      });
    const stop = await startFileWatcherListener(dispatch as never, getState);

    for (let elapsed = 0; elapsed < 400; elapsed += 40) {
      handlers["file-changed"]?.({ payload: { path: checklistPath, kind: "modified" } });
      await vi.advanceTimersByTimeAsync(40);
    }

    expect(mockRefreshLiveCockpitContent).toHaveBeenCalled();
    stop();
  });

  it("runs a final quiet-window artifact refresh after the immediate bounded refresh", async () => {
    const dispatch = vi.fn();
    const checklistPath = "/ws/epics/E0007-demo/T0001-demo/checklist.md";
    const getState = () =>
      state({
        harness: { liveCockpitSessionId: 7, piRpcSessionIds: [7] },
        sessions: { byId: { 7: { cockpitChecklistPath: checklistPath } } },
      });
    const stop = await startFileWatcherListener(dispatch as never, getState);

    handlers["file-changed"]?.({ payload: { path: checklistPath, kind: "modified" } });
    await vi.advanceTimersByTimeAsync(500);

    expect(mockRefreshLiveCockpitContent).toHaveBeenCalledTimes(2);
    expect(mockRefreshLiveCockpitContent).toHaveBeenLastCalledWith({
      sessionId: 7,
      filePaths: [checklistPath],
    });
    stop();
  });

  it("settles a non-atomic delete-then-write artifact sequence within the bounded window", async () => {
    const dispatch = vi.fn();
    const frictionPath = "/ws/epics/E0007-demo/T0002-guided/friction.md";
    const getState = () =>
      state({
        harness: {
          liveCockpitSessionId: null,
          piRpcSessionIds: [8],
          piRpcSessionIdByCockpitId: { 8: "guided-create-task-20260715-093000Z" },
          piRpcSessionLabelByCockpitId: { 8: "Create task · bug fix · E0007" },
        },
        sessions: { byId: { 8: { cockpitFrictionPath: frictionPath } } },
      });
    const stop = await startFileWatcherListener(dispatch as never, getState);

    handlers["file-changed"]?.({ payload: { path: frictionPath, kind: "deleted" } });
    await vi.advanceTimersByTimeAsync(25);
    handlers["file-changed"]?.({ payload: { path: frictionPath, kind: "modified" } });
    await vi.advanceTimersByTimeAsync(75);

    expect(mockRefreshLiveCockpitContent).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(250);
    expect(mockRefreshLiveCockpitContent).toHaveBeenCalledTimes(2);
    expect(mockRefreshLiveCockpitContent).toHaveBeenLastCalledWith({
      sessionId: 8,
      filePaths: [frictionPath],
    });
    stop();
  });

  it("routes .lock watcher activation without session provenance for the thunk guard", async () => {
    const dispatch = vi.fn();
    const lockPath = "/ws/epics/E0007-demo/T0001-demo/.lock";
    const getState = () =>
      state({
        harness: { liveCockpitSessionId: 7, piRpcSessionIds: [7, 8] },
      });
    const stop = await startFileWatcherListener(dispatch as never, getState);

    handlers["file-changed"]?.({ payload: { path: lockPath, kind: "modified" } });
    await vi.advanceTimersByTimeAsync(60);

    expect(mockProcessTaskActivated).toHaveBeenCalledWith({
      taskPath: "/ws/epics/E0007-demo/T0001-demo",
      filePaths: [lockPath],
    });
    expect(mockProcessTaskActivated.mock.calls[0]?.[0]).not.toHaveProperty("sessionId");
    stop();
  });

  it("starts the scheduled harness git refresh on native-sync-enabled startup and stops it on teardown", async () => {
    const dispatch = vi.fn();
    const stop = await startFileWatcherListener(dispatch as never, state);

    expect(mockStartScheduledHarnessGitRefresh).toHaveBeenCalledTimes(1);
    expect(mockStartScheduledHarnessGitRefresh).toHaveBeenCalledWith(
      expect.any(Function),
      expect.any(Function),
      expect.any(Function),
    );
    expect(mockStopScheduledHarnessGitRefresh).toHaveBeenCalledTimes(1);

    stop();
    expect(mockStopScheduledHarnessGitRefresh).toHaveBeenCalledTimes(2);
    expect(mockResetStaleDevProcessCleanupScheduler).toHaveBeenCalledTimes(2);
  });

  it("does not mark repos paths as pending native git sync paths", async () => {
    const dispatch = vi.fn();
    const stop = await startFileWatcherListener(dispatch as never, state);

    handlers["file-changed"]?.({
      payload: { path: "/ws/repos/km-payment/src/index.ts", kind: "modified" },
    });
    await vi.advanceTimersByTimeAsync(60);

    expect(dispatch.mock.calls.some(([action]) => action.type === gitSyncPathsMarked.type)).toBe(
      false,
    );
    stop();
  });
});
