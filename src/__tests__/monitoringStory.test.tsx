import { act, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useCiFailureMonitor } from "../features/monitoring/hooks/useCiFailureMonitor";
import { useRemoteCiMonitor } from "../features/monitoring/hooks/useRemoteCiMonitor";
import { WorkspaceCiIndicator } from "../features/monitoring/ui/WorkspaceCiIndicator";
import { RemoteCiIndicator } from "../features/monitoring/ui/RemoteCiIndicator";
import { NetworkAvailabilityIndicator } from "../features/monitoring/ui/NetworkAvailabilityIndicator";
import { useAppSelector } from "../store/hooks";
import { selectWorkspaceCiMonitorRecord } from "../features/monitoring/state/ciMonitorSelectors";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import type { CiMonitorSnapshot, RemoteCiMonitorSnapshot } from "../shared/monitoring";
import { createRemoteCiIdleSnapshot } from "../features/monitoring/domain/remoteCiMonitorPolicy";
import {
  createTestStore,
  makeCiMonitorSnapshot,
  makeWorkspaceCiMonitorRecord,
  makePivanWorkspaceWithTasks,
  makeKanbanTaskScenario,
} from "./factories";
import { renderWithProviders } from "./test-utils";

const native = vi.hoisted(() => ({
  localListen: vi.fn(),
  remoteListen: vi.fn(),
  localStart: vi.fn(),
  remoteStart: vi.fn(),
  localStop: vi.fn(),
  remoteStop: vi.fn(),
  history: vi.fn(),
}));
vi.mock("../services/ciMonitor", () => ({
  onCiMonitorSnapshot: native.localListen,
  startCiMonitorScheduler: native.localStart,
  stopCiMonitorScheduler: native.localStop,
  recordLocalCiHistoryError: native.history,
}));
vi.mock("../services/remoteCiMonitor", () => ({
  onRemoteCiMonitorSnapshot: native.remoteListen,
  startRemoteCiMonitorScheduler: native.remoteStart,
  stopRemoteCiMonitorScheduler: native.remoteStop,
}));

function ConnectedIndicators() {
  useCiFailureMonitor();
  useRemoteCiMonitor();
  const record = useAppSelector(selectWorkspaceCiMonitorRecord);
  const remote = useAppSelector((state) => state.remoteCiMonitor);
  return (
    <>
      <WorkspaceCiIndicator record={record} />
      <RemoteCiIndicator {...remote} />
      <NetworkAvailabilityIndicator />
    </>
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  for (const capability of [
    native.localStart,
    native.remoteStart,
    native.localStop,
    native.remoteStop,
    native.history,
  ])
    capability.mockResolvedValue(undefined);
});
afterEach(() => vi.useRealTimers());

it("protects connected unavailable, network recovery, distinct indicators and workspace disposal without navigation", async () => {
  const store = createTestStore();
  const workspace = makePivanWorkspaceWithTasks([
    makeKanbanTaskScenario({
      kanban: {
        remoteCi: {
          activeRequests: [
            {
              requestId: "req",
              epicId: "E0007",
              epicPath: "/ws/epics/E0007",
              taskId: "T1001",
              taskPath: "/ws/epics/E0007/T1001",
              repository: { label: "pivan", owner: "eye1", name: "pivan" },
              kind: "feature",
              workflow: { name: "CI", path: null, id: null },
              requiredChecks: [],
              targetBranch: "main",
              targetRef: "feature",
              requiredSha: "abc",
              pullRequest: null,
              registeredAt: "2026-09-23T00:00:00Z",
              state: "pending",
              lastObservation: null,
            },
          ],
          runHistory: [],
        },
      },
    }),
  ]);
  store.dispatch(workspaceLoaded(workspace));
  const selection = store.getState().selection;
  const tabs = store.getState().tabs;
  const liveSession = store.getState().harness.liveCockpitSessionId;
  const localCallbacks: Array<(snapshot: CiMonitorSnapshot) => void> = [];
  const remoteCallbacks: Array<(snapshot: RemoteCiMonitorSnapshot) => void> = [];
  const localDispose = vi.fn();
  const remoteDispose = vi.fn();
  native.localListen.mockImplementation((callback) => {
    localCallbacks.push(callback);
    return Promise.resolve(localDispose);
  });
  native.remoteListen.mockImplementation((callback) => {
    remoteCallbacks.push(callback);
    return Promise.resolve(remoteDispose);
  });
  const { unmount } = renderWithProviders(<ConnectedIndicators />, { store });
  await act(async () => {
    await Promise.resolve();
  });
  const local = makeCiMonitorSnapshot({
    workspaceHealth: makeWorkspaceCiMonitorRecord({
      source: "harness-control",
      state: "unavailable",
      error: "Could not resolve host: github.com",
    }),
  });
  const unavailable = {
    ...createRemoteCiIdleSnapshot("/ws", "2026-09-23T00:00:00Z"),
    state: "unavailable" as const,
    active: 1,
    unavailable: 68,
    summary: "Remote CI hygiene: 1 active, 0 failed, 68 unavailable",
  };
  act(() => {
    localCallbacks[0](local);
    remoteCallbacks[0](unavailable);
  });
  act(() => vi.advanceTimersByTime(60_000));
  expect(screen.getByText("CI —")).toBeInTheDocument();
  expect(document.querySelector(".workspace-ci-indicator--remote")).toBeNull();
  expect(store.getState().remoteCiMonitor.snapshot).toEqual(unavailable);
  expect(native.remoteStart).toHaveBeenCalledTimes(1);
  expect(remoteDispose).not.toHaveBeenCalled();

  const remote = {
    ...createRemoteCiIdleSnapshot("/ws", "2026-09-23T00:00:00Z"),
    state: "failed" as const,
    failed: 1,
    unavailable: 68,
    error: "remote check failed",
    raw: {
      items: [
        {
          path: "/ws/epics/E0007-fixture/T1001-monitor/kanban.json",
          failed: 1,
          requestDiagnostics: [
            {
              requestId: "req",
              category: "historical-cancellation",
              reason: "Original attempt proof unavailable",
            },
          ],
        },
      ],
    },
  };
  act(() => {
    localCallbacks[0](local);
    remoteCallbacks[0](remote);
  });
  expect(store.getState().networkAvailability.outage?.dependency).toBe("git");
  expect(store.getState().ciMonitor.workspaceHealth?.state).toBe("unavailable");
  expect(store.getState().remoteCiMonitor.snapshot).toEqual(remote);
  act(() => vi.advanceTimersByTime(60_000));
  expect(screen.getByText("CI —")).toBeInTheDocument();
  const remoteStatus = screen.getByText("☁ CI ! 1").closest("[role='status']")!;
  expect(remoteStatus).toHaveClass("workspace-ci-indicator--danger");
  expect(remoteStatus).toHaveAttribute(
    "aria-label",
    "Remote CI hygiene. Remote CI: 1 task with unresolved CI alarms\nError: remote check failed\nFailed requests: 1 (retained adverse obligations, not necessarily current failing jobs)\nUnresolved remote CI tasks:\n- E0007/T1001 monitor — 1 historical cancellation; reconciliation unresolved. Original attempt proof unavailable\nChecked: 2026-09-23T00:00:00Z\nUnavailable requests: 68 (may overlap retained alarms)",
  );
  act(() =>
    localCallbacks[0](
      makeCiMonitorSnapshot({ workspaceHealth: makeWorkspaceCiMonitorRecord({ state: "passed" }) }),
    ),
  );
  expect(store.getState().networkAvailability.outage).toBeNull();
  expect(screen.queryByText("CI —")).not.toBeInTheDocument();
  expect(screen.getByText("☁ CI ! 1")).toBeInTheDocument();
  expect(store.getState().tabs).toEqual(tabs); // monitor facts do not mutate editor state
  await act(async () => {
    store.dispatch(workspaceLoaded({ ...workspace, root: "/next" }));
  });
  expect(localDispose).toHaveBeenCalledTimes(1);
  expect(remoteDispose).toHaveBeenCalledTimes(1);
  const beforeLate = {
    local: store.getState().ciMonitor,
    remote: store.getState().remoteCiMonitor,
  };
  act(() => {
    localCallbacks[0](local);
    remoteCallbacks[0](remote);
    localCallbacks[1](local);
    remoteCallbacks[1](remote);
  });
  expect(store.getState().ciMonitor).toEqual(beforeLate.local);
  expect(store.getState().remoteCiMonitor).toEqual(beforeLate.remote);
  expect(store.getState().selection).toEqual(selection);
  expect(store.getState().tabs).toEqual({
    ...tabs,
    documentWorkspaceRoot: "/next",
    documentViewHistory: [],
  }); // workspace fact invalidates recall only; navigation/documents remain unchanged
  expect(store.getState().harness.liveCockpitSessionId).toBe(liveSession);
  unmount();
  expect(native.localStop).toHaveBeenCalledTimes(2);
  expect(native.remoteStop).toHaveBeenCalledTimes(2);
});
