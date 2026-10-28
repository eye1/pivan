import { act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useTaskRetention } from "../app/hooks/useTaskRetention";
import { useTaskSuccessors } from "../features/kanban/events/useTaskSuccessors";
import { useCreatorRequests } from "../features/session-launch/hooks/useCreatorRequests";
import { useCiFailureMonitor } from "../features/monitoring/hooks/useCiFailureMonitor";
import { useRemoteCiMonitor } from "../features/monitoring/hooks/useRemoteCiMonitor";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { createTestStore, makePivanWorkspaceWithTasks } from "./factories/index";
import { renderHookWithProviders } from "./test-utils";

const effects = vi.hoisted(() => ({
  local: vi.fn(),
  remote: vi.fn(),
  disposeLocal: vi.fn(),
  disposeRemote: vi.fn(),
  retention: vi.fn(),
  stopRetention: vi.fn(),
  starts: vi.fn(),
  successors: vi.fn(),
  creators: vi.fn(),
}));
vi.mock("../features/monitoring/application/localMonitor", () => ({
  observeLocalMonitor: effects.local,
}));
vi.mock("../features/monitoring/application/remoteMonitor", () => ({
  observeRemoteMonitor: effects.remote,
}));
vi.mock("../services/taskRetention", () => ({
  startTaskRetentionScheduler: effects.retention,
  stopTaskRetentionScheduler: effects.stopRetention,
}));
vi.mock("../services/taskStart", () => ({
  pendingTaskStarts: effects.starts,
  taskStartOperation: vi.fn(),
}));
vi.mock("../services/taskSuccessor", () => ({
  pendingTaskSuccessors: effects.successors,
  taskSuccessorOperation: vi.fn(),
}));

vi.mock("../services/taskCreateSession", () => ({
  pendingCreatorRequests: effects.creators,
  creatorRequestOperation: vi.fn(),
}));

function useJobs(enabled?: boolean) {
  useCiFailureMonitor(enabled);
  useRemoteCiMonitor(enabled);
  useTaskRetention(enabled);
  useTaskSuccessors(enabled);
  useCreatorRequests(enabled);
}
function selectedStore() {
  const store = createTestStore();
  store.dispatch(workspaceLoaded(makePivanWorkspaceWithTasks([])));
  return store;
}

describe("manual diagnostic background lifetimes", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    effects.local.mockReturnValue(effects.disposeLocal);
    effects.remote.mockReturnValue(effects.disposeRemote);
    effects.retention.mockResolvedValue(undefined);
    effects.stopRetention.mockResolvedValue(undefined);
    effects.starts.mockResolvedValue([]);
    effects.successors.mockResolvedValue([]);
    effects.creators.mockResolvedValue([]);
  });
  afterEach(() => vi.useRealTimers());

  it("does not subscribe, schedule, reconcile or stop foreign jobs when disabled", async () => {
    const store = selectedStore();
    const view = renderHookWithProviders(() => useJobs(false), { store });
    act(() =>
      store.dispatch(workspaceLoaded({ ...makePivanWorkspaceWithTasks([]), root: "/other" })),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    view.unmount();
    for (const effect of Object.values(effects)) expect(effect).not.toHaveBeenCalled();
  });

  it("preserves default-enabled lifetimes and disposes only those owned lifetimes", async () => {
    const view = renderHookWithProviders(() => useJobs(), { store: selectedStore() });
    await act(async () => {
      await Promise.resolve();
    });
    expect(effects.local).toHaveBeenCalledTimes(1);
    expect(effects.remote).toHaveBeenCalledTimes(1);
    expect(effects.retention).toHaveBeenCalledTimes(1);
    expect(effects.starts).toHaveBeenCalledTimes(1);
    expect(effects.successors).toHaveBeenCalledTimes(1);
    expect(effects.creators).toHaveBeenCalledTimes(1);
    view.unmount();
    expect(effects.disposeLocal).toHaveBeenCalledTimes(1);
    expect(effects.disposeRemote).toHaveBeenCalledTimes(1);
    expect(effects.stopRetention).toHaveBeenCalledWith(...effects.retention.mock.calls[0]);
  });

  it("cleans an enabled lifetime before disabling and does not start another interval", async () => {
    let enabled = true;
    const view = renderHookWithProviders(() => useJobs(enabled), { store: selectedStore() });
    await act(async () => {
      await Promise.resolve();
    });
    enabled = false;
    view.rerender();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(effects.starts).toHaveBeenCalledTimes(1);
    expect(effects.successors).toHaveBeenCalledTimes(1);
    expect(effects.creators).toHaveBeenCalledTimes(1);
    expect(effects.disposeLocal).toHaveBeenCalledTimes(1);
    expect(effects.disposeRemote).toHaveBeenCalledTimes(1);
    expect(effects.stopRetention).toHaveBeenCalledTimes(1);
    view.unmount();
    expect(effects.stopRetention).toHaveBeenCalledTimes(1);
  });
});
