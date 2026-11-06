import { act, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useCiFailureMonitor } from "../features/monitoring/hooks/useCiFailureMonitor";
import { useRemoteCiMonitor } from "../features/monitoring/hooks/useRemoteCiMonitor";
import { WorkspaceCiIndicator } from "../features/monitoring/ui/WorkspaceCiIndicator";
import { RemoteCiIndicator } from "../features/monitoring/ui/RemoteCiIndicator";
import { useAppSelector } from "../store/hooks";
import { selectWorkspaceCiMonitorRecord } from "../features/monitoring/state/ciMonitorSelectors";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import type { CiMonitorSnapshot, RemoteCiMonitorSnapshot } from "../shared/monitoring";
import { branchSnapshot, protectedBranch } from "./factories/branchHealth";
import {
  createTestStore,
  makeCiMonitorSnapshot,
  makeWorkspaceCiMonitorRecord,
  makePivanWorkspaceWithTasks,
  makeKanbanTaskScenario,
} from "./factories";
import { renderWithProviders, openIndicatorDetails } from "./test-utils";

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

it("protects connected network errors, independent CI recovery and workspace disposal without navigation", async () => {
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
  const unavailable = branchSnapshot([
    protectedBranch({ state: "unavailable", failures: {}, error: "HTTP 403" }),
  ]);
  act(() => {
    localCallbacks[0](local);
    remoteCallbacks[0](unavailable);
  });
  act(() => vi.advanceTimersByTime(60_000));
  expect(screen.getByText("CI —")).toBeInTheDocument();
  expect(document.querySelector(".workspace-ci-indicator--remote")).toHaveTextContent("☁ CI —");
  expect(store.getState().remoteCiMonitor.snapshot).toEqual(unavailable);
  expect(native.remoteStart).toHaveBeenCalledTimes(1);
  expect(remoteDispose).not.toHaveBeenCalled();

  const remote = { ...branchSnapshot(), error: "remote check failed" };
  act(() => {
    localCallbacks[0](local);
    remoteCallbacks[0](remote);
  });
  expect(store.getState().ciMonitor.workspaceHealth?.error).toBe(
    "Could not resolve host: github.com",
  );
  expect(screen.queryByText(/Net offline|Net checking/)).not.toBeInTheDocument();
  expect(store.getState().ciMonitor.workspaceHealth?.state).toBe("unavailable");
  expect(store.getState().remoteCiMonitor.snapshot).toEqual(remote);
  act(() => vi.advanceTimersByTime(60_000));
  expect(screen.getByText("CI —")).toBeInTheDocument();
  const remoteStatus = screen.getByText("☁ CI ! 1").closest("[role='status']")!;
  expect(remoteStatus).toHaveClass("workspace-ci-indicator--danger");
  expect(remoteStatus.getAttribute("aria-label")).toContain("coverage incomplete");
  expect(remoteStatus.getAttribute("aria-label")).not.toContain("remote check failed");
  openIndicatorDetails(remoteStatus);
  expect(screen.getByRole("dialog")).toHaveTextContent("example/source");
  expect(screen.getByRole("dialog")).toHaveTextContent("main · Unavailable · failure retained");
  expect(screen.getByRole("dialog")).toHaveTextContent("Protected CI verification incomplete");
  expect(screen.getByRole("link", { name: "Optional tests" })).toHaveAttribute(
    "href",
    "https://github.com/example/source/actions/runs/10",
  );
  act(() =>
    localCallbacks[0](
      makeCiMonitorSnapshot({ workspaceHealth: makeWorkspaceCiMonitorRecord({ state: "passed" }) }),
    ),
  );
  expect(store.getState().remoteCiMonitor.snapshot).toEqual(remote);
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
