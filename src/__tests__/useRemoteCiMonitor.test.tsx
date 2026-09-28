import { act } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createTestStore,
  makeKanbanTaskScenario,
  makePivanWorkspaceWithTasks,
} from "./factories/index";
import { renderHookWithProviders } from "./test-utils";
import { useRemoteCiMonitor } from "../features/monitoring/hooks/useRemoteCiMonitor";
import { ACTIVE_REMOTE_CI_MONITOR_INTERVAL_MS } from "../features/monitoring/domain/remoteCiMonitorPolicy";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import type { WorkspaceSummary } from "../types";
import type { RemoteCiMonitorSnapshot } from "../shared/monitoring";
import type { KanbanRemoteCiRequest } from "../shared/kanban";

const {
  mockOnRemoteCiMonitorSnapshot,
  mockStartRemoteCiMonitorScheduler,
  mockStopRemoteCiMonitorScheduler,
} = vi.hoisted(() => ({
  mockOnRemoteCiMonitorSnapshot: vi.fn(),
  mockStartRemoteCiMonitorScheduler: vi.fn(),
  mockStopRemoteCiMonitorScheduler: vi.fn(),
}));

vi.mock("../services/remoteCiMonitor", () => ({
  onRemoteCiMonitorSnapshot: (...args: unknown[]) => mockOnRemoteCiMonitorSnapshot(...args),
  startRemoteCiMonitorScheduler: (...args: unknown[]) => mockStartRemoteCiMonitorScheduler(...args),
  stopRemoteCiMonitorScheduler: (...args: unknown[]) => mockStopRemoteCiMonitorScheduler(...args),
}));

const activeRequest = {
  requestId: "req-1",
  epicId: "E0007",
  epicPath: "/ws/epics/E0007-repohub-gui",
  taskId: "T0777",
  taskPath: "/ws/epics/E0007-repohub-gui/T0777-remote-ci-monitor-hook-coverage",
  repository: { label: "repohub-gui", owner: "example-org", name: "repohub-gui" },
  kind: "feature",
  workflow: { name: "CI", path: ".github/workflows/ci.yaml", id: "ci" },
  requiredChecks: [],
  targetBranch: "main",
  targetRef: "t0777-remote-ci-monitor-hook-coverage",
  requiredSha: "abc123",
  pullRequest: { number: 777, url: "https://github.com/example-org/repohub-gui/pull/777" },
  registeredAt: "2026-08-13T13:00:00Z",
  state: "pending",
  lastObservation: null,
} satisfies KanbanRemoteCiRequest;

function workspaceWithActiveRequests(
  requests: KanbanRemoteCiRequest[] = [activeRequest],
): WorkspaceSummary {
  return makePivanWorkspaceWithTasks([
    makeKanbanTaskScenario({
      id: "T0777",
      slug: "remote-ci-monitor-hook-coverage",
      path: "/ws/epics/E0007-repohub-gui/T0777-remote-ci-monitor-hook-coverage",
      kanban: {
        remoteCi: {
          activeRequests: requests,
          runHistory: [],
        },
      },
    }),
  ]);
}

function remoteSnapshot(overrides: Partial<RemoteCiMonitorSnapshot> = {}): RemoteCiMonitorSnapshot {
  return {
    checkedAt: "2026-08-13T13:30:00Z",
    workspaceRoot: "/ws",
    state: "pending",
    summary: "Remote CI is still running for one task-linked request.",
    active: 1,
    resolved: 0,
    failed: 0,
    unavailable: 0,
    mergePending: 0,
    changedTasks: 1,
    raw: { source: "test" },
    error: null,
    ...overrides,
  };
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("useRemoteCiMonitor", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockOnRemoteCiMonitorSnapshot.mockResolvedValue(vi.fn());
    mockStartRemoteCiMonitorScheduler.mockResolvedValue(undefined);
    mockStopRemoteCiMonitorScheduler.mockResolvedValue(undefined);
  });

  it("is a no-op when there is no workspace root", async () => {
    const store = createTestStore();

    renderHookWithProviders(() => useRemoteCiMonitor(), { store });
    await flush();

    expect(mockOnRemoteCiMonitorSnapshot).not.toHaveBeenCalled();
    expect(mockStartRemoteCiMonitorScheduler).not.toHaveBeenCalled();
    expect(mockStopRemoteCiMonitorScheduler).not.toHaveBeenCalled();
    expect(store.getState().remoteCiMonitor.inFlight).toBe(false);
    expect(store.getState().remoteCiMonitor.snapshot).toBeNull();
  });

  it("records an idle snapshot and stops the scheduler when no active request exists", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspaceWithActiveRequests([])));

    renderHookWithProviders(() => useRemoteCiMonitor(), { store });
    await flush();

    expect(mockOnRemoteCiMonitorSnapshot).not.toHaveBeenCalled();
    expect(mockStartRemoteCiMonitorScheduler).not.toHaveBeenCalled();
    expect(mockStopRemoteCiMonitorScheduler).toHaveBeenCalledTimes(1);
    expect(store.getState().remoteCiMonitor).toMatchObject({
      inFlight: false,
      lastError: null,
      snapshot: {
        workspaceRoot: "/ws",
        state: "passed",
        summary: "Remote CI hygiene idle: no active task-linked remote CI requests.",
        active: 0,
        resolved: 0,
        failed: 0,
        unavailable: 0,
        mergePending: 0,
        changedTasks: 0,
        raw: null,
        error: null,
      },
    });
    expect(store.getState().remoteCiMonitor.lastSweepAt).not.toBeNull();
  });

  it("starts the sweep, waits for the listener, and starts the active scheduler", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspaceWithActiveRequests()));
    const unlisten = vi.fn();
    let resolveListen!: () => void;
    mockOnRemoteCiMonitorSnapshot.mockImplementationOnce(
      () =>
        new Promise<() => void>((resolve) => {
          resolveListen = () => resolve(unlisten);
        }),
    );

    renderHookWithProviders(() => useRemoteCiMonitor(), { store });
    await flush();

    expect(store.getState().remoteCiMonitor.inFlight).toBe(true);
    expect(mockOnRemoteCiMonitorSnapshot).toHaveBeenCalledTimes(1);
    expect(mockStartRemoteCiMonitorScheduler).not.toHaveBeenCalled();

    resolveListen();
    await flush();

    expect(mockStartRemoteCiMonitorScheduler).toHaveBeenCalledWith({
      workspaceRoot: "/ws",
      intervalMs: ACTIVE_REMOTE_CI_MONITOR_INTERVAL_MS,
    });
    expect(unlisten).not.toHaveBeenCalled();
  });

  it("does not cancel native delivery for failed-to-pending observations or request replacement", async () => {
    const store = createTestStore();
    store.dispatch(
      workspaceLoaded(workspaceWithActiveRequests([{ ...activeRequest, state: "failed" }])),
    );
    const { unmount } = renderHookWithProviders(() => useRemoteCiMonitor(), { store });
    await flush();
    for (const request of [
      activeRequest,
      { ...activeRequest, requestId: "replacement", requiredSha: "new-head" },
    ]) {
      act(() => {
        store.dispatch(workspaceLoaded(workspaceWithActiveRequests([request])));
      });
      await flush();
      expect(mockStartRemoteCiMonitorScheduler).toHaveBeenCalledTimes(1);
      expect(mockStopRemoteCiMonitorScheduler).not.toHaveBeenCalled();
    }
    unmount();
    expect(mockStopRemoteCiMonitorScheduler).toHaveBeenCalledTimes(1);
  });

  it("dispatches remote CI snapshots into monitor state", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspaceWithActiveRequests()));
    let snapshotCallback: ((snapshot: RemoteCiMonitorSnapshot) => void) | null = null;
    mockOnRemoteCiMonitorSnapshot.mockImplementationOnce(
      (cb: (snapshot: RemoteCiMonitorSnapshot) => void) => {
        snapshotCallback = cb;
        return Promise.resolve(vi.fn());
      },
    );

    renderHookWithProviders(() => useRemoteCiMonitor(), { store });
    await flush();

    act(() => {
      snapshotCallback!(remoteSnapshot({ state: "failed", failed: 1, error: "CI failed" }));
    });

    expect(store.getState().remoteCiMonitor).toMatchObject({
      inFlight: false,
      lastSweepAt: "2026-08-13T13:30:00Z",
      lastError: "CI failed",
      snapshot: {
        workspaceRoot: "/ws",
        state: "failed",
        failed: 1,
        changedTasks: 1,
        error: "CI failed",
      },
    });
  });

  it("ignores foreign-workspace and cancelled listener snapshots", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspaceWithActiveRequests()));
    let callback!: (snapshot: RemoteCiMonitorSnapshot) => void;
    mockOnRemoteCiMonitorSnapshot.mockImplementation((cb: typeof callback) => {
      callback = cb;
      return Promise.resolve(vi.fn());
    });
    const { unmount } = renderHookWithProviders(() => useRemoteCiMonitor(), { store });
    await flush();
    act(() => callback(remoteSnapshot({ workspaceRoot: "/other-workspace" })));
    expect(store.getState().remoteCiMonitor.snapshot).toBeNull();
    unmount();
    act(() => callback(remoteSnapshot()));
    expect(store.getState().remoteCiMonitor.snapshot).toBeNull();
  });

  it("records a listener failure as a sweep error and does not start the scheduler", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspaceWithActiveRequests()));
    mockOnRemoteCiMonitorSnapshot.mockRejectedValueOnce(new Error("listen boom"));

    renderHookWithProviders(() => useRemoteCiMonitor(), { store });
    await flush();

    expect(mockStartRemoteCiMonitorScheduler).not.toHaveBeenCalled();
    expect(store.getState().remoteCiMonitor.inFlight).toBe(false);
    expect(store.getState().remoteCiMonitor.lastError).toBe("listen boom");
    expect(store.getState().remoteCiMonitor.lastSweepAt).not.toBeNull();
  });

  it("records a scheduler start failure as a sweep error after listener setup", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspaceWithActiveRequests()));
    mockOnRemoteCiMonitorSnapshot.mockResolvedValueOnce(vi.fn());
    mockStartRemoteCiMonitorScheduler.mockRejectedValueOnce(new Error("scheduler boom"));

    renderHookWithProviders(() => useRemoteCiMonitor(), { store });
    await flush();

    expect(mockStartRemoteCiMonitorScheduler).toHaveBeenCalledTimes(1);
    expect(store.getState().remoteCiMonitor.inFlight).toBe(false);
    expect(store.getState().remoteCiMonitor.lastError).toBe("scheduler boom");
    expect(store.getState().remoteCiMonitor.lastSweepAt).not.toBeNull();
  });

  it("unlistens and stops the scheduler on normal cleanup", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspaceWithActiveRequests()));
    const unlisten = vi.fn();
    mockOnRemoteCiMonitorSnapshot.mockResolvedValueOnce(unlisten);

    const { unmount } = renderHookWithProviders(() => useRemoteCiMonitor(), { store });
    await flush();

    unmount();

    expect(unlisten).toHaveBeenCalledTimes(1);
    expect(mockStopRemoteCiMonitorScheduler).toHaveBeenCalledTimes(1);
  });

  it("cleans up a late listener without starting after cancelled listen setup", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspaceWithActiveRequests()));
    const lateUnlisten = vi.fn();
    let resolveListen!: () => void;
    mockOnRemoteCiMonitorSnapshot.mockImplementationOnce(
      () =>
        new Promise<() => void>((resolve) => {
          resolveListen = () => resolve(lateUnlisten);
        }),
    );

    const { unmount } = renderHookWithProviders(() => useRemoteCiMonitor(), { store });

    unmount();
    resolveListen();
    await flush();

    expect(lateUnlisten).toHaveBeenCalledTimes(1);
    expect(mockStartRemoteCiMonitorScheduler).not.toHaveBeenCalled();
    expect(mockStopRemoteCiMonitorScheduler).toHaveBeenCalledTimes(1);
    expect(store.getState().remoteCiMonitor.lastError).toBeNull();
  });
});
