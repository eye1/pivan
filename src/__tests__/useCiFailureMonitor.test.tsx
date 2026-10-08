import { act } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createTestStore,
  makeCiMonitorSnapshot,
  makeKanbanTaskScenario,
  makePivanWorkspaceWithTasks,
} from "./factories/index";
import { renderHookWithProviders } from "./test-utils";
import { useCiFailureMonitor } from "../features/monitoring/hooks/useCiFailureMonitor";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import type { WorkspaceSummary } from "../types";
import type { CiMonitorSnapshot } from "../shared/monitoring";

const {
  mockOnCiMonitorSnapshot,
  mockRecordLocalCiHistoryError,
  mockStartCiMonitorScheduler,
  mockStopCiMonitorScheduler,
} = vi.hoisted(() => ({
  mockOnCiMonitorSnapshot: vi.fn(),
  mockRecordLocalCiHistoryError: vi.fn(),
  mockStartCiMonitorScheduler: vi.fn(),
  mockStopCiMonitorScheduler: vi.fn(),
}));

vi.mock("../services/ciMonitor", () => ({
  onCiMonitorSnapshot: (...args: unknown[]) => mockOnCiMonitorSnapshot(...args),
  recordLocalCiHistoryError: (...args: unknown[]) => mockRecordLocalCiHistoryError(...args),
  startCiMonitorScheduler: (...args: unknown[]) => mockStartCiMonitorScheduler(...args),
  stopCiMonitorScheduler: (...args: unknown[]) => mockStopCiMonitorScheduler(...args),
}));

const CI_MONITOR_INTERVAL_MS = 3 * 60 * 1000;

function workspaceWithTrackedPr(): WorkspaceSummary {
  return makePivanWorkspaceWithTasks(
    [
      makeKanbanTaskScenario({
        id: "T0312",
        slug: "ci-failure-monitoring",
        path: "/ws/epics/E0007-repohub-gui/T0312-ci",
        progressText: "70%",
        progressPercent: 70,
        kanban: {
          currentLane: "Review/PR",
          repositories: [
            {
              name: "repohub-gui",
              baseBranch: "main",
              featureBranch: "feature",
              deployTarget: null,
              pullRequests: [
                {
                  number: 7,
                  url: "https://github.com/acme/repo/pull/7",
                  state: "open",
                  ci: "pending",
                  taskLink: null,
                },
              ],
            },
          ],
        },
      }),
    ],
    {
      epicOverrides: { statusText: null },
      workspaceOverrides: {
        repos: [{ name: "repohub-gui", path: "/ws/repos/repohub-gui", isGitRepo: true }],
      },
    },
  );
}

function snapshot() {
  return makeCiMonitorSnapshot();
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
  });
}

describe("useCiFailureMonitor", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockRecordLocalCiHistoryError.mockResolvedValue(undefined);
    mockStartCiMonitorScheduler.mockResolvedValue(undefined);
    mockStopCiMonitorScheduler.mockResolvedValue(undefined);
  });

  it("is a no-op when there is no workspace", async () => {
    const store = createTestStore();
    renderHookWithProviders(() => useCiFailureMonitor(), { store });
    await flush();

    expect(mockOnCiMonitorSnapshot).not.toHaveBeenCalled();
    expect(mockStartCiMonitorScheduler).not.toHaveBeenCalled();
    expect(store.getState().ciMonitor.inFlight).toBe(false);
  });

  it("waits for the snapshot listener before starting the scheduler", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspaceWithTrackedPr()));
    const unlisten = vi.fn();
    let resolveListen!: () => void;
    mockOnCiMonitorSnapshot.mockImplementationOnce(
      () =>
        new Promise<() => void>((resolve) => {
          resolveListen = () => resolve(unlisten);
        }),
    );

    renderHookWithProviders(() => useCiFailureMonitor(), { store });
    await flush();

    expect(mockOnCiMonitorSnapshot).toHaveBeenCalledTimes(1);
    expect(mockStartCiMonitorScheduler).not.toHaveBeenCalled();

    resolveListen();
    await flush();

    expect(mockStartCiMonitorScheduler).toHaveBeenCalledWith({
      workspaceRoot: "/ws",
      trackedPrTasks: [
        {
          taskPath: "/ws/epics/E0007-repohub-gui/T0312-ci",
          prRef: "https://github.com/acme/repo/pull/7",
          repoPath: "/ws/repos/repohub-gui",
        },
      ],
      intervalMs: CI_MONITOR_INTERVAL_MS,
    });
  });

  it("starts the sweep, subscribes to snapshots, and requests the scheduler with tracked PR tasks", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspaceWithTrackedPr()));
    const unlisten = vi.fn();
    let snapshotCallback: ((snapshot: CiMonitorSnapshot) => void) | null = null;
    mockOnCiMonitorSnapshot.mockImplementationOnce((cb: (snapshot: CiMonitorSnapshot) => void) => {
      snapshotCallback = cb;
      return Promise.resolve(unlisten);
    });

    renderHookWithProviders(() => useCiFailureMonitor(), { store });
    await flush();

    // Sweep started immediately.
    expect(store.getState().ciMonitor.inFlight).toBe(true);
    expect(store.getState().ciMonitor.lastError).toBeNull();

    expect(mockOnCiMonitorSnapshot).toHaveBeenCalledTimes(1);
    expect(mockStartCiMonitorScheduler).toHaveBeenCalledWith({
      workspaceRoot: "/ws",
      trackedPrTasks: [
        {
          taskPath: "/ws/epics/E0007-repohub-gui/T0312-ci",
          prRef: "https://github.com/acme/repo/pull/7",
          repoPath: "/ws/repos/repohub-gui",
        },
      ],
      intervalMs: CI_MONITOR_INTERVAL_MS,
    });

    // A snapshot replaces in-flight state and clears lastError.
    act(() => {
      snapshotCallback!(snapshot());
    });
    expect(store.getState().ciMonitor.inFlight).toBe(false);
    expect(store.getState().ciMonitor.lastSweepAt).toBe("2026-06-19T00:00:00Z");
    expect(store.getState().ciMonitor.lastError).toBeNull();
    expect(store.getState().ciMonitor.workspaceHealth?.repository).toBe("acme/pivan-workspace");
  });

  it("ignores foreign-workspace and cancelled listener snapshots", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspaceWithTrackedPr()));
    let callback!: (snapshot: CiMonitorSnapshot) => void;
    mockOnCiMonitorSnapshot.mockImplementation((cb: typeof callback) => {
      callback = cb;
      return Promise.resolve(vi.fn());
    });
    const { unmount } = renderHookWithProviders(() => useCiFailureMonitor(), { store });
    await flush();
    act(() => callback(makeCiMonitorSnapshot({ workspaceRoot: "/other-workspace" })));
    expect(store.getState().ciMonitor.inFlight).toBe(true);
    unmount();
    act(() => callback(snapshot()));
    expect(store.getState().ciMonitor.inFlight).toBe(true);
  });

  it("records a listener failure as a sweep error", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspaceWithTrackedPr()));
    mockOnCiMonitorSnapshot.mockImplementationOnce(() => Promise.reject(new Error("listen boom")));

    renderHookWithProviders(() => useCiFailureMonitor(), { store });
    await flush();

    const ci = store.getState().ciMonitor;
    expect(ci.inFlight).toBe(false);
    expect(ci.lastError).toBe("listen boom");
    expect(ci.lastSweepAt).not.toBeNull();
    expect(mockStartCiMonitorScheduler).not.toHaveBeenCalled();
    expect(mockRecordLocalCiHistoryError).toHaveBeenCalledTimes(1);
    expect(mockRecordLocalCiHistoryError).toHaveBeenCalledWith({
      workspaceRoot: "/ws",
      monitorStage: "snapshot-listener",
      summary: "Local harness check snapshot listener could not start",
      error: "listen boom",
    });
  });

  it("records a scheduler start failure as a sweep error", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspaceWithTrackedPr()));
    mockOnCiMonitorSnapshot.mockResolvedValueOnce(vi.fn());
    mockStartCiMonitorScheduler.mockRejectedValueOnce(new Error("scheduler boom"));

    renderHookWithProviders(() => useCiFailureMonitor(), { store });
    await flush();

    const ci = store.getState().ciMonitor;
    expect(ci.inFlight).toBe(false);
    expect(ci.lastError).toBe("scheduler boom");
    expect(mockRecordLocalCiHistoryError).toHaveBeenCalledTimes(1);
    expect(mockRecordLocalCiHistoryError).toHaveBeenCalledWith({
      workspaceRoot: "/ws",
      monitorStage: "scheduler-start",
      summary: "Local harness check scheduler could not start",
      error: "scheduler boom",
    });
  });

  it("unlistens and stops the scheduler on cleanup", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspaceWithTrackedPr()));
    const unlisten = vi.fn();
    mockOnCiMonitorSnapshot.mockResolvedValueOnce(unlisten);

    const { unmount } = renderHookWithProviders(() => useCiFailureMonitor(), { store });
    await flush();

    unmount();

    expect(unlisten).toHaveBeenCalledTimes(1);
    expect(mockStopCiMonitorScheduler).toHaveBeenCalledTimes(1);
  });

  it("cleans up the listener if unmount happens before listen resolves (cancelled branch)", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspaceWithTrackedPr()));
    const lateUnlisten = vi.fn();
    let resolveListen!: () => void;
    mockOnCiMonitorSnapshot.mockImplementationOnce(
      () =>
        new Promise<() => void>((resolve) => {
          resolveListen = () => resolve(lateUnlisten);
        }),
    );

    const { unmount } = renderHookWithProviders(() => useCiFailureMonitor(), { store });
    // Unmount before the listen promise resolves.
    unmount();

    // Now resolve the listen promise: the cancelled branch must call the
    // returned unlisten immediately instead of storing it.
    resolveListen();
    await flush();

    expect(lateUnlisten).toHaveBeenCalledTimes(1);
    expect(mockStartCiMonitorScheduler).not.toHaveBeenCalled();
    expect(mockStopCiMonitorScheduler).toHaveBeenCalledTimes(1);
    expect(store.getState().ciMonitor.lastError).toBeNull();
  });
});
