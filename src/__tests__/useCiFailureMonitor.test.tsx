import { act, renderHook } from "@testing-library/react";
import { Provider } from "react-redux";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { createTestStore } from "./factories/store";
import { useCiFailureMonitor } from "../hooks/useCiFailureMonitor";
import { workspaceLoaded } from "../store/slices/workspaceSlice";
import type { CiMonitorSnapshot, WorkspaceSummary } from "../types";

const { mockOnCiMonitorSnapshot, mockStartCiMonitorScheduler, mockStopCiMonitorScheduler } =
  vi.hoisted(() => ({
    mockOnCiMonitorSnapshot: vi.fn(),
    mockStartCiMonitorScheduler: vi.fn(),
    mockStopCiMonitorScheduler: vi.fn(),
  }));

vi.mock("../services/ciMonitor", () => ({
  onCiMonitorSnapshot: (...args: unknown[]) => mockOnCiMonitorSnapshot(...args),
  startCiMonitorScheduler: (...args: unknown[]) => mockStartCiMonitorScheduler(...args),
  stopCiMonitorScheduler: (...args: unknown[]) => mockStopCiMonitorScheduler(...args),
}));

const CI_MONITOR_INTERVAL_MS = 5 * 60 * 1000;

function workspaceWithTrackedPr(): WorkspaceSummary {
  return {
    root: "/ws",
    repos: [{ name: "repohub-gui", path: "/ws/repos/repohub-gui", isGitRepo: true }],
    epics: [
      {
        id: "E0007",
        slug: "repohub-gui",
        path: "/ws/epics/E0007-repohub-gui",
        statusText: null,
        tasks: [
          {
            id: "T312",
            slug: "ci-failure-monitoring",
            path: "/ws/epics/E0007-repohub-gui/T312-ci",
            hasChecklist: true,
            latestVersion: "v1",
            statusText: "🟡 In progress",
            progressText: "70%",
            progressPercent: 70,
            lock: null,
            kanban: {
              modeType: "Dispatcher-managed",
              autonomyLevel: "A3",
              ownerSession: null,
              lastUpdated: null,
              currentLane: "Review/PR",
              substate: "Running",
              returnCount: 0,
              targetReturnLane: null,
              repos: ["repohub-gui"],
              baseBranch: "origin/main",
              featureBranch: "feature",
              pr: null,
              prUrl: "https://github.com/acme/repo/pull/7",
              prNumber: "#7",
              prState: "open",
              prCi: "pending",
              prTaskLink: null,
              deployTarget: "none",
              guardrails: [],
              handoffNextAction: null,
              handoffResumePrompt: null,
              handoffEvidence: null,
              transitions: [],
              pushback: null,
              scheduler: null,
              warnings: [],
            },
          },
        ],
      },
    ],
  };
}

function snapshot() {
  return {
    checkedAt: "2026-06-19T00:00:00Z",
    prRecords: [],
    workspaceHealth: {
      source: "harness-control" as const,
      repository: "acme/km-repo-tasks",
      branch: "main",
      state: "passed" as const,
      summary: "ok",
      checkedAt: "2026-06-19T00:00:00Z",
      runId: 1,
      runName: "CI",
      runUrl: "https://example.test/run/1",
      headSha: "abc",
      failingChecks: [],
      pendingChecks: [],
      error: null,
    },
  };
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
  });
}

describe("useCiFailureMonitor", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockStartCiMonitorScheduler.mockResolvedValue(undefined);
    mockStopCiMonitorScheduler.mockResolvedValue(undefined);
  });

  it("is a no-op when there is no workspace", async () => {
    const store = createTestStore();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <Provider store={store}>{children}</Provider>
    );

    renderHook(() => useCiFailureMonitor(), { wrapper });
    await flush();

    expect(mockOnCiMonitorSnapshot).not.toHaveBeenCalled();
    expect(mockStartCiMonitorScheduler).not.toHaveBeenCalled();
    expect(store.getState().ciMonitor.inFlight).toBe(false);
  });

  it("starts the sweep, subscribes to snapshots, and requests the scheduler with tracked PR tasks", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspaceWithTrackedPr()));
    const wrapper = ({ children }: { children: ReactNode }) => (
      <Provider store={store}>{children}</Provider>
    );

    const unlisten = vi.fn();
    let snapshotCallback: ((snapshot: CiMonitorSnapshot) => void) | null = null;
    mockOnCiMonitorSnapshot.mockImplementationOnce(
      (cb: (snapshot: CiMonitorSnapshot) => void) => {
        snapshotCallback = cb;
        return Promise.resolve(unlisten);
      },
    );

    renderHook(() => useCiFailureMonitor(), { wrapper });
    await flush();

    // Sweep started immediately.
    expect(store.getState().ciMonitor.inFlight).toBe(true);
    expect(store.getState().ciMonitor.lastError).toBeNull();

    expect(mockOnCiMonitorSnapshot).toHaveBeenCalledTimes(1);
    expect(mockStartCiMonitorScheduler).toHaveBeenCalledWith({
      workspaceRoot: "/ws",
      trackedPrTasks: [
        {
          taskPath: "/ws/epics/E0007-repohub-gui/T312-ci",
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
    expect(store.getState().ciMonitor.workspaceHealth?.repository).toBe("acme/km-repo-tasks");
  });

  it("records a listener failure as a sweep error", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspaceWithTrackedPr()));
    const wrapper = ({ children }: { children: ReactNode }) => (
      <Provider store={store}>{children}</Provider>
    );

    mockOnCiMonitorSnapshot.mockImplementationOnce(() => Promise.reject(new Error("listen boom")));

    renderHook(() => useCiFailureMonitor(), { wrapper });
    await flush();

    const ci = store.getState().ciMonitor;
    expect(ci.inFlight).toBe(false);
    expect(ci.lastError).toBe("listen boom");
    expect(ci.lastSweepAt).not.toBeNull();
  });

  it("records a scheduler start failure as a sweep error", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspaceWithTrackedPr()));
    const wrapper = ({ children }: { children: ReactNode }) => (
      <Provider store={store}>{children}</Provider>
    );

    mockOnCiMonitorSnapshot.mockResolvedValueOnce(vi.fn());
    mockStartCiMonitorScheduler.mockRejectedValueOnce(new Error("scheduler boom"));

    renderHook(() => useCiFailureMonitor(), { wrapper });
    await flush();

    const ci = store.getState().ciMonitor;
    expect(ci.inFlight).toBe(false);
    expect(ci.lastError).toBe("scheduler boom");
  });

  it("unlistens and stops the scheduler on cleanup", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspaceWithTrackedPr()));
    const wrapper = ({ children }: { children: ReactNode }) => (
      <Provider store={store}>{children}</Provider>
    );

    const unlisten = vi.fn();
    mockOnCiMonitorSnapshot.mockResolvedValueOnce(unlisten);

    const { unmount } = renderHook(() => useCiFailureMonitor(), { wrapper });
    await flush();

    unmount();

    expect(unlisten).toHaveBeenCalledTimes(1);
    expect(mockStopCiMonitorScheduler).toHaveBeenCalledTimes(1);
  });

  it("cleans up the listener if unmount happens before listen resolves (cancelled branch)", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspaceWithTrackedPr()));
    const wrapper = ({ children }: { children: ReactNode }) => (
      <Provider store={store}>{children}</Provider>
    );

    const lateUnlisten = vi.fn();
    let resolveListen!: () => void;
    mockOnCiMonitorSnapshot.mockImplementationOnce(
      () =>
        new Promise<() => void>((resolve) => {
          resolveListen = () => resolve(lateUnlisten);
        }),
    );

    const { unmount } = renderHook(() => useCiFailureMonitor(), { wrapper });
    // Unmount before the listen promise resolves.
    unmount();

    // Now resolve the listen promise: the cancelled branch must call the
    // returned unlisten immediately instead of storing it.
    resolveListen();
    await flush();

    expect(lateUnlisten).toHaveBeenCalledTimes(1);
    expect(mockStopCiMonitorScheduler).toHaveBeenCalledTimes(1);
    // A later scheduler rejection must be suppressed because cancelled is true.
    expect(store.getState().ciMonitor.lastError).toBeNull();
  });
});
