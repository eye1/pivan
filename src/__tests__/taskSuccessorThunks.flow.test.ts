import { beforeEach, expect, it, vi } from "vitest";
import { createTestStore } from "./factories/store";
import {
  makeWorkspaceSummary,
  makeEpicSummary,
  makeTaskSummary,
  makeKanbanMetadata,
} from "./factories/index";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { reconcileTaskSuccessors } from "../features/kanban/events/taskSuccessorThunks";
import { pendingTaskSuccessors, taskSuccessorOperation } from "../services/taskSuccessor";
import { startKanbanSchedulerDispatcher } from "../features/kanban/state/kanbanThunks";
import { scanCurrentWorkspace } from "../services/workspace";
import wire from "../../tools/pivan-harness/tests/fixtures/task-successor-v1.json";

vi.mock("../services/taskSuccessor", () => ({
  pendingTaskSuccessors: vi.fn(),
  taskSuccessorOperation: vi.fn(),
}));
const { launch } = vi.hoisted(() => ({ launch: vi.fn<() => Promise<void>>() }));
vi.mock("../features/kanban/state/kanbanThunks", () => ({
  startKanbanSchedulerDispatcher: vi.fn(
    () => () => Object.assign(Promise.resolve(), { unwrap: launch }),
  ),
}));
const gates = { qaManualSmoke: true, reviewPr: true, deployRelease: true };
const task = makeTaskSummary({
  id: "T0002",
  path: wire.request.taskPath,
  kanban: makeKanbanMetadata({ hitlGates: gates }),
});
const workspace = makeWorkspaceSummary({
  root: wire.request.workspaceRoot,
  epics: [makeEpicSummary({ tasks: [task] })],
});
vi.mock("../services/workspace", () => ({ scanCurrentWorkspace: vi.fn(async () => workspace) }));
beforeEach(() => {
  vi.clearAllMocks();
  launch.mockReset().mockResolvedValue(undefined);
  vi.mocked(pendingTaskSuccessors).mockResolvedValue([wire.request]);
  vi.mocked(taskSuccessorOperation).mockImplementation(async (_id, operation, outcome) => ({
    status: operation === "finish" ? outcome! : "claimed",
  }));
});
it("uses the shared protocol and normal background dispatcher with successor gates and defaults", async () => {
  const store = createTestStore();
  store.dispatch(workspaceLoaded(workspace));
  const before = store.getState();
  await store.dispatch(reconcileTaskSuccessors({ workspaceRoot: workspace.root })).unwrap();
  expect(startKanbanSchedulerDispatcher).toHaveBeenCalledExactlyOnceWith({
    task,
    successorRequestId: wire.request.id,
    navigation: { stayInKanban: true },
  });
  expect(taskSuccessorOperation).toHaveBeenLastCalledWith(wire.request.id, "finish", "started");
  expect(store.getState().selection).toEqual(before.selection);
  expect(store.getState().tabs).toEqual(before.tabs);
  expect(store.getState().harness.liveCockpitSessionId).toEqual(
    before.harness.liveCockpitSessionId,
  );
  expect(store.getState().uiPrefs.notifications).toEqual(before.uiPrefs.notifications);
});
it.each(["already-consumed", "busy", "rejected", "uncertain"])(
  "never launches a %s request",
  async (status) => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    vi.mocked(taskSuccessorOperation).mockResolvedValue({ status });
    await store.dispatch(reconcileTaskSuccessors({ workspaceRoot: workspace.root })).unwrap();
    expect(startKanbanSchedulerDispatcher).not.toHaveBeenCalled();
    expect(store.getState().uiPrefs.notifications).toHaveLength(
      ["already-consumed", "busy"].includes(status) ? 0 : 1,
    );
  },
);
it("does not claim foreign workspace requests", async () => {
  const store = createTestStore();
  store.dispatch(workspaceLoaded(workspace));
  await store.dispatch(reconcileTaskSuccessors({ workspaceRoot: "/other" })).unwrap();
  expect(taskSuccessorOperation).not.toHaveBeenCalled();
});
it("retains ambiguous startup without undoing predecessor completion or retrying", async () => {
  const store = createTestStore();
  store.dispatch(workspaceLoaded(workspace));
  launch.mockRejectedValueOnce(new Error("RPC outcome unknown"));
  await store.dispatch(reconcileTaskSuccessors({ workspaceRoot: workspace.root })).unwrap();
  expect(taskSuccessorOperation).toHaveBeenLastCalledWith(wire.request.id, "finish", "uncertain");
  expect(startKanbanSchedulerDispatcher).toHaveBeenCalledTimes(1);
  expect(store.getState().uiPrefs.notifications).toEqual([
    expect.objectContaining({
      message:
        "T0002 may not have started: RPC outcome unknown. Check its session before starting it again.",
    }),
  ]);
});
it("says once that a successor refused before dispatch did not start", async () => {
  const store = createTestStore();
  store.dispatch(workspaceLoaded(workspace));
  vi.mocked(scanCurrentWorkspace).mockResolvedValueOnce({ ...workspace, epics: [] });
  await store.dispatch(reconcileTaskSuccessors({ workspaceRoot: workspace.root })).unwrap();
  expect(startKanbanSchedulerDispatcher).not.toHaveBeenCalled();
  expect(taskSuccessorOperation).toHaveBeenLastCalledWith(wire.request.id, "finish", "skipped");
  expect(store.getState().uiPrefs.notifications).toEqual([
    expect.objectContaining({ message: "T0002 did not start: Successor no longer exists." }),
  ]);
});
