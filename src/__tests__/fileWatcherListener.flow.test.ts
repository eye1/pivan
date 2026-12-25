import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  startFileWatcherListener,
  requestStartupStaleDevProcessCleanup,
} from "../app/events/fileWatcher";
import {
  comparisonInvalidated,
  comparisonMetadataChanged,
  gitSyncPathsMarked,
} from "../features/git/state/gitSlice";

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
  mockWasRecentlySaved,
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
  mockWasRecentlySaved: vi.fn<(path: string) => boolean>(() => false),
  mockRefreshWorkspaceSummary: vi.fn((payload: unknown) => ({
    type: "workspace/refreshWatchedSummary",
    payload,
  })),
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
  wasRecentlySaved: mockWasRecentlySaved,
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
  refreshWatchedWorkspaceSummary: (payload: unknown) => mockRefreshWorkspaceSummary(payload),
  ensureDirectoryLoaded: (payload: unknown) => mockEnsureDirectoryLoaded(payload),
}));

vi.mock("../features/git/state/gitThunks", () => ({
  loadAllGitStatus: (payload: unknown) => mockLoadAllGitStatus(payload),
  loadDiff: (payload: unknown) => mockLoadDiff(payload),
  runHarnessGitCleanup: (payload: unknown) => mockRunHarnessGitCleanup(payload),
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

import { gitBackgroundFixture } from "./factories/gitBackground";

function state(overrides: Record<string, unknown> = {}) {
  const root =
    (overrides.workspace as { summary?: { root: string } } | undefined)?.summary?.root ?? "/ws";
  return {
    tabs: { byId: {} },
    workspace: { summary: { root: "/ws", epics: [], repos: [] }, expandedPaths: [] },
    harness: { liveCockpitSessionId: null, piRpcSessionIds: [] },
    sessions: { byId: {} },
    git: {
      selectedDiffPath: null,
      nativeBackground: gitBackgroundFixture({ workspaceRoot: root }),
    },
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

  it("coalesces distinct summary paths and drains one follow-up during a slow refresh", async () => {
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const dispatch = vi.fn((action: { type: string }) =>
      action.type === "workspace/refreshWatchedSummary" &&
      mockRefreshWorkspaceSummary.mock.calls.length === 1
        ? pending
        : undefined,
    );
    const stop = await startFileWatcherListener(dispatch as never, () => state());
    const emit = (path: string) =>
      handlers["file-changed"]?.({ payload: { path, kind: "modified" } });
    const first = "/ws/epics/E0001-example/T0001-example/checklist.md";
    const second = "/ws/epics/E0001-example/T0002-example/kanban.json";
    emit(first);
    emit(first);
    emit(second);
    await vi.advanceTimersByTimeAsync(60);
    expect(mockRefreshWorkspaceSummary).toHaveBeenNthCalledWith(1, {
      root: "/ws",
      paths: [first, second],
    });
    emit(second);
    await vi.advanceTimersByTimeAsync(60);
    emit(first);
    await vi.advanceTimersByTimeAsync(60);
    expect(mockRefreshWorkspaceSummary).toHaveBeenCalledTimes(1);
    finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(mockRefreshWorkspaceSummary).toHaveBeenNthCalledWith(2, {
      root: "/ws",
      paths: [second, first],
    });
    stop();
  });

  it("keeps watcher refresh active but never queues Pi sync without the dev opt-in", async () => {
    vi.stubEnv("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "");
    const dispatch = vi.fn();
    const stop = await startFileWatcherListener(dispatch as never, state);
    handlers["file-changed"]?.({ payload: { path: "/ws/README.md", kind: "modified" } });
    await vi.advanceTimersByTimeAsync(60);
    expect(mockRefreshWorkspaceSummary).toHaveBeenCalled();
    expect(mockRunHarnessGitCleanup).not.toHaveBeenCalled();
    expect(dispatch.mock.calls.some(([action]) => action.type === gitSyncPathsMarked.type)).toBe(
      false,
    );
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
    requestStartupStaleDevProcessCleanup(dispatch as never, root);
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

  it("requests only stale dev process cleanup at listener startup", async () => {
    const dispatch = vi.fn();
    const stop = await startFileWatcherListener(dispatch as never, state);

    expect(mockRunHarnessGitCleanup).not.toHaveBeenCalled();
    expect(mockRequestStaleDevProcessCleanup).toHaveBeenCalledWith(dispatch, "/ws", {
      bypassCooldown: true,
      reason: "startup",
    });

    await vi.advanceTimersByTimeAsync(1000);

    expect(mockRunHarnessGitCleanup).not.toHaveBeenCalled();
    stop();
  });

  it("does not request startup process cleanup before workspace selection", async () => {
    const dispatch = vi.fn();
    const noWorkspaceState = () => state({ workspace: { summary: null, expandedPaths: [] } });
    const stop = await startFileWatcherListener(dispatch as never, noWorkspaceState);

    await vi.advanceTimersByTimeAsync(1000);

    expect(mockRunHarnessGitCleanup).not.toHaveBeenCalled();
    expect(mockStartScheduledHarnessGitRefresh).not.toHaveBeenCalled();
    expect(mockRequestStaleDevProcessCleanup).not.toHaveBeenCalled();
    stop();
  });

  it("requests startup process cleanup when a workspace arrives after listener startup", async () => {
    const dispatch = vi.fn();
    const noWorkspaceState = () => state({ workspace: { summary: null, expandedPaths: [] } });
    const stop = await startFileWatcherListener(dispatch as never, noWorkspaceState);

    requestStartupStaleDevProcessCleanup(dispatch as never, "/late-ws");

    expect(mockRequestStaleDevProcessCleanup).toHaveBeenCalledWith(dispatch, "/late-ws", {
      bypassCooldown: true,
      reason: "startup",
    });
    expect(mockStartScheduledHarnessGitRefresh).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1000);
    expect(mockRunHarnessGitCleanup).not.toHaveBeenCalled();
    stop();
  });

  it("requests startup process cleanup even when native Git sync is disabled", async () => {
    vi.stubEnv("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "");
    const dispatch = vi.fn();
    const noWorkspaceState = () => state({ workspace: { summary: null, expandedPaths: [] } });
    const stop = await startFileWatcherListener(dispatch as never, noWorkspaceState);

    requestStartupStaleDevProcessCleanup(dispatch as never, "/late-ws");
    await vi.advanceTimersByTimeAsync(1000);

    expect(mockRequestStaleDevProcessCleanup).toHaveBeenCalledWith(dispatch, "/late-ws", {
      bypassCooldown: true,
      reason: "startup",
    });
    expect(mockRunHarnessGitCleanup).not.toHaveBeenCalled();
    expect(mockStartScheduledHarnessGitRefresh).not.toHaveBeenCalled();
    stop();
  });

  it("does not duplicate startup process cleanup for repeated same-root lifecycle updates", async () => {
    const dispatch = vi.fn();
    const lateWorkspaceState = () =>
      state({
        workspace: { summary: { root: "/late-ws", epics: [], repos: [] }, expandedPaths: [] },
      });
    const stop = await startFileWatcherListener(dispatch as never, lateWorkspaceState);
    vi.clearAllMocks();

    requestStartupStaleDevProcessCleanup(dispatch as never, "/late-ws");
    requestStartupStaleDevProcessCleanup(dispatch as never, "/late-ws");
    await vi.advanceTimersByTimeAsync(1000);

    expect(mockRequestStaleDevProcessCleanup).not.toHaveBeenCalled();
    expect(mockStartScheduledHarnessGitRefresh).not.toHaveBeenCalled();
    expect(mockRunHarnessGitCleanup).not.toHaveBeenCalled();
    stop();
  });

  it("requests startup process cleanup again when the workspace root changes", async () => {
    const dispatch = vi.fn();
    const firstWorkspaceState = () =>
      state({ workspace: { summary: { root: "/ws-a", epics: [], repos: [] }, expandedPaths: [] } });
    const stop = await startFileWatcherListener(dispatch as never, firstWorkspaceState);
    vi.clearAllMocks();

    requestStartupStaleDevProcessCleanup(dispatch as never, "/ws-b");

    expect(mockRequestStaleDevProcessCleanup).toHaveBeenCalledWith(dispatch, "/ws-b", {
      bypassCooldown: true,
      reason: "startup",
    });
    expect(mockStartScheduledHarnessGitRefresh).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(mockRunHarnessGitCleanup).not.toHaveBeenCalled();
    stop();
  });

  it("retains Pi pending paths but never dispatches automatic Git on watcher bursts", async () => {
    const dispatch = vi.fn();
    const stop = await startFileWatcherListener(dispatch as never, state);
    for (let i = 0; i < 100; i++)
      handlers["file-changed"]?.({ payload: { path: "/ws/README.md", kind: "modified" } });
    await vi.advanceTimersByTimeAsync(60);
    expect(dispatch).toHaveBeenCalledWith(gitSyncPathsMarked(["/ws/README.md"]));
    expect(mockRunHarnessGitCleanup).not.toHaveBeenCalled();
    stop();
  });

  it("has no frontend delayed cleanup at the former cooldown boundary", async () => {
    const dispatch = vi.fn();
    const stop = await startFileWatcherListener(dispatch as never, state);
    handlers["file-changed"]?.({ payload: { path: "/ws/README.md", kind: "modified" } });
    await vi.advanceTimersByTimeAsync(300_000);
    expect(mockRunHarnessGitCleanup).not.toHaveBeenCalled();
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
    expect(dispatch).toHaveBeenCalledWith(comparisonMetadataChanged("/ws/.git/index"));
    expect(dispatch).toHaveBeenCalledWith(
      comparisonMetadataChanged("/ws/repos/foo/.git/refs/heads/main"),
    );
    expect(dispatch).not.toHaveBeenCalledWith(comparisonInvalidated(null));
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

  it("coalesces live cockpit refresh for the active task artifact paths", async () => {
    const dispatch = vi.fn();
    const checklistPath = "/ws/epics/E0007-demo/T0001-demo/checklist.md";
    const tracePath = "/ws/epics/E0007-demo/T0001-demo/trace.md";
    const frictionPath = "/ws/epics/E0007-demo/T0001-demo/friction.md";
    const planPath = "/ws/epics/E0007-demo/T0001-demo/plan.md";
    const techSpecPath = "/ws/epics/E0007-demo/T0001-demo/tech-spec.md";
    const reviewPath = "/ws/epics/E0007-demo/T0001-demo/review.md";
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
              cockpitReviewPath: reviewPath,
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
    handlers["file-changed"]?.({ payload: { path: reviewPath, kind: "created" } });
    await vi.advanceTimersByTimeAsync(60);

    const paths = [checklistPath, tracePath, frictionPath, planPath, techSpecPath, reviewPath];
    expect(mockRefreshLiveCockpitContent).toHaveBeenCalledWith({ sessionId: 7, filePaths: paths });
    expect(dispatch).toHaveBeenCalledWith({
      type: "harness/refreshCockpitIfTouched",
      payload: { sessionId: 7, filePaths: paths },
    });
    expect(mockRefreshWorkspaceSummary).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(440);
    expect(mockRefreshWorkspaceSummary).toHaveBeenCalledTimes(1);
    stop();
  });

  it("refreshes only the chosen brief on removal and editor echoes, without rereading the editor", async () => {
    const path = "/ws/epics/E0007-demo/briefs/chosen.md";
    const other = "/ws/epics/E0007-demo/briefs/other.md";
    const dispatch = vi.fn();
    const stop = await startFileWatcherListener(dispatch as never, () =>
      state({
        tabs: { byId: { current: { kind: "project-file", path } } },
        harness: { liveCockpitSessionId: 7, piRpcSessionIds: [7, 8] },
        sessions: { byId: { 8: { cockpitBrief: { path } } } },
      }),
    );
    try {
      handlers["file-changed"]?.({ payload: { path: other, kind: "modified" } });
      handlers["file-changed"]?.({ payload: { path, kind: "deleted" } });
      await vi.advanceTimersByTimeAsync(60);
      expect(mockRefreshLiveCockpitContent).toHaveBeenCalledExactlyOnceWith({
        sessionId: 8,
        filePaths: [path],
      });
      await vi.advanceTimersByTimeAsync(300);
      mockRefreshLiveCockpitContent.mockClear();
      mockRefreshOpenCleanTabs.mockClear();
      mockWasRecentlySaved.mockReturnValueOnce(true);
      handlers["file-changed"]?.({ payload: { path, kind: "modified" } });
      await vi.advanceTimersByTimeAsync(60);
      expect(mockRefreshLiveCockpitContent).toHaveBeenCalledExactlyOnceWith({
        sessionId: 8,
        filePaths: [path],
      });
      expect(mockRefreshOpenCleanTabs).not.toHaveBeenCalled();
    } finally {
      stop();
    }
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

    expect(mockStartScheduledHarnessGitRefresh).not.toHaveBeenCalled();
    expect(mockStopScheduledHarnessGitRefresh).not.toHaveBeenCalled();

    stop();
    expect(mockStopScheduledHarnessGitRefresh).not.toHaveBeenCalled();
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
