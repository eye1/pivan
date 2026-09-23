import { act } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestStore, makePivanWorkspaceWithTasks } from "./factories/index";
import { renderHookWithProviders } from "./test-utils";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { useTaskRetention } from "../app/hooks/useTaskRetention";

const { start, stop } = vi.hoisted(() => ({ start: vi.fn(), stop: vi.fn() }));
vi.mock("../services/taskRetention", () => ({
  startTaskRetentionScheduler: start,
  stopTaskRetentionScheduler: stop,
}));

describe("selected-workspace retention lifecycle", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    start.mockResolvedValue(undefined);
    stop.mockResolvedValue(undefined);
  });

  it("does nothing without a selected workspace", () => {
    const store = createTestStore();
    const view = renderHookWithProviders(() => useTaskRetention(), { store });
    view.unmount();
    expect(start).not.toHaveBeenCalled();
    expect(stop).not.toHaveBeenCalled();
  });

  it("starts with no Pi sessions or Remote CI tasks, not on every rescan", () => {
    const store = createTestStore();
    const workspace = makePivanWorkspaceWithTasks([]);
    store.dispatch(workspaceLoaded(workspace));
    const view = renderHookWithProviders(() => useTaskRetention(), { store });
    expect(start).toHaveBeenCalledTimes(1);
    act(() => store.dispatch(workspaceLoaded({ ...workspace })));
    expect(start).toHaveBeenCalledTimes(1);
    const [root, runId] = start.mock.calls[0];
    view.unmount();
    expect(stop).toHaveBeenCalledWith(root, runId);
  });

  it("switches and closes using the exact prior lifecycle identity", () => {
    const store = createTestStore();
    const workspace = makePivanWorkspaceWithTasks([]);
    store.dispatch(workspaceLoaded(workspace));
    const view = renderHookWithProviders(() => useTaskRetention(), { store });
    const first = start.mock.calls[0];
    act(() => store.dispatch(workspaceLoaded({ ...workspace, root: "/another-workspace" })));
    expect(stop).toHaveBeenCalledWith(...first);
    expect(start).toHaveBeenCalledTimes(2);
    expect(start.mock.calls[1][0]).toBe("/another-workspace");
    expect(start.mock.calls[1][1]).not.toBe(first[1]);
    view.unmount();
    expect(stop).toHaveBeenCalledWith(...start.mock.calls[1]);
  });
});
