import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestStore } from "./factories/store";
import { makeWorkspaceSummary, makeEpicSummary, makeTaskSummary } from "./factories";
import { uiPrefsSlice } from "../store/slices/uiPrefsSlice";
import { workspaceLoaded } from "../store/slices/workspaceSlice";
import { reconcileTaskReady } from "../store/thunks/taskReadyThunks";
import { pendingTaskReady, taskReadyOperation } from "../services/taskReady";
import { startKanbanSchedulerDispatcher } from "../store/thunks/kanbanThunks";

vi.mock("../services/taskReady", () => ({
  pendingTaskReady: vi.fn(),
  taskReadyOperation: vi.fn(),
}));
vi.mock("../store/thunks/kanbanThunks", () => ({
  startKanbanSchedulerDispatcher: vi.fn(
    () => () => Object.assign(Promise.resolve(), { unwrap: () => Promise.resolve() }),
  ),
}));
const tasks = ["T0001", "T0002"].map((id) =>
  makeTaskSummary({ id, path: `/ws/epics/E0005-test/${id}-created` }),
);
const workspace = makeWorkspaceSummary({ root: "/ws", epics: [makeEpicSummary({ tasks })] });
vi.mock("../services/workspace", () => ({ scanCurrentWorkspace: vi.fn(async () => workspace) }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(pendingTaskReady).mockResolvedValue(
    tasks.map((task) => ({ eventId: task.id, workspaceRoot: "/ws", taskPath: task.path.slice(4) })),
  );
  vi.mocked(taskReadyOperation).mockImplementation(async (_session, _event, op, outcome) => ({
    status: op === "finish" ? outcome! : "claimed",
  }));
});

describe("verified background handoff", () => {
  it("handles every ticket independently with saved gates, no overrides and no focus changes", async () => {
    const store = createTestStore({
      uiPrefs: {
        ...uiPrefsSlice.getInitialState(),
        defaultKanbanQaSmokeGate: true,
        defaultKanbanReviewPrGate: true,
        defaultKanbanDeployReleaseGate: true,
      },
    });
    store.dispatch(workspaceLoaded(workspace));
    const before = store.getState();
    await store.dispatch(reconcileTaskReady({ rpcSessionId: "creator" })).unwrap();
    expect(startKanbanSchedulerDispatcher).toHaveBeenCalledTimes(2);
    expect(startKanbanSchedulerDispatcher).toHaveBeenCalledWith({
      task: tasks[0],
      guidedReady: { rpcSessionId: "creator", eventId: "T0001" },
      hitlGates: { qaManualSmoke: true, reviewPr: true, deployRelease: true },
      navigation: { stayInKanban: true },
    });
    expect(store.getState().selection).toEqual(before.selection);
    expect(store.getState().tabs).toEqual(before.tabs);
    expect(store.getState().harness.liveCockpitSessionId).toEqual(
      before.harness.liveCockpitSessionId,
    );
    expect(store.getState().uiPrefs.kanbanStayInKanbanByWorkspace).toEqual({});
  });
  it("does not launch replayed, rejected or foreign requests", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    vi.mocked(taskReadyOperation)
      .mockResolvedValueOnce({ status: "already-consumed" })
      .mockResolvedValueOnce({ status: "rejected", message: "not finalized" });
    await store.dispatch(reconcileTaskReady({ rpcSessionId: "creator" })).unwrap();
    expect(startKanbanSchedulerDispatcher).not.toHaveBeenCalled();
    store.dispatch(workspaceLoaded({ ...workspace, root: "/foreign" }));
    await store.dispatch(reconcileTaskReady({ rpcSessionId: "creator" })).unwrap();
    expect(startKanbanSchedulerDispatcher).not.toHaveBeenCalled();
  });
});
