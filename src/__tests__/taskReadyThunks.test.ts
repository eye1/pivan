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
  vi.mocked(startKanbanSchedulerDispatcher).mockImplementation(
    () => () => Object.assign(Promise.resolve(), { unwrap: () => Promise.resolve() }),
  );
  vi.mocked(pendingTaskReady).mockResolvedValue(
    tasks.map((task) => ({ eventId: task.id, workspaceRoot: "/ws", taskPath: task.path.slice(4) })),
  );
  vi.mocked(taskReadyOperation).mockImplementation(async (_session, _event, op, outcome) => ({
    status: op === "finish" ? outcome! : "claimed",
    message: "Inspect Kanban session evidence. Never republish; use Resume for a recorded session.",
  }));
});

describe("verified background handoff", () => {
  it("handles every ticket independently with saved gates, no overrides and no focus changes", async () => {
    const store = createTestStore({
      uiPrefs: {
        ...uiPrefsSlice.getInitialState(),
        notifications: [{ id: "unrelated", type: "info", message: "Unrelated information" }],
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
    expect(startKanbanSchedulerDispatcher).toHaveBeenNthCalledWith(2, {
      task: tasks[1],
      guidedReady: { rpcSessionId: "creator", eventId: "T0002" },
      hitlGates: { qaManualSmoke: true, reviewPr: true, deployRelease: true },
      navigation: { stayInKanban: true },
    });
    for (const task of tasks) {
      expect(taskReadyOperation).toHaveBeenCalledWith("creator", task.id, "finish", "started");
    }
    expect(store.getState().uiPrefs.notifications).toEqual(before.uiPrefs.notifications);
    expect(store.getState().selection).toEqual(before.selection);
    expect(store.getState().tabs).toEqual(before.tabs);
    expect(store.getState().harness.liveCockpitSessionId).toEqual(
      before.harness.liveCockpitSessionId,
    );
    expect(store.getState().uiPrefs.kanbanStayInKanbanByWorkspace).toEqual({});
  });
  it.each(["rejected", "skipped", "uncertain"])(
    "keeps the %s warning between successful tickets without stopping the batch",
    async (status) => {
      const store = createTestStore();
      store.dispatch(workspaceLoaded(workspace));
      const requests = tasks.map((task) => ({
        eventId: task.id,
        workspaceRoot: "/ws",
        taskPath: task.path.slice(4),
      }));
      vi.mocked(pendingTaskReady).mockResolvedValue([
        requests[0],
        { ...requests[0], eventId: "warning" },
        requests[1],
      ]);
      vi.mocked(taskReadyOperation)
        .mockResolvedValueOnce({ status: "claimed" })
        .mockResolvedValueOnce({ status: "started", message: "Use Resume, never republish." })
        .mockResolvedValueOnce({ status, message: "Inspect Kanban; use Resume, never republish." });

      await store.dispatch(reconcileTaskReady({ rpcSessionId: "creator" })).unwrap();

      expect(startKanbanSchedulerDispatcher).toHaveBeenCalledTimes(2);
      expect(taskReadyOperation).toHaveBeenLastCalledWith("creator", "T0002", "finish", "started");
      expect(store.getState().uiPrefs.notifications).toEqual([
        {
          id: "task-ready-warning",
          type: "warning",
          message: `${requests[0].taskPath}: autostart ${status}. Inspect Kanban; use Resume, never republish.`,
        },
      ]);
    },
  );

  it.each(["dispatcher", "finish", "disconnected"])(
    "preserves uncertain recovery after %s failure and processes the next ticket",
    async (failure) => {
      const store = createTestStore();
      store.dispatch(workspaceLoaded(workspace));
      if (failure === "dispatcher") {
        vi.mocked(startKanbanSchedulerDispatcher).mockImplementationOnce(
          () => () =>
            Object.assign(Promise.resolve(), {
              unwrap: () => Promise.reject(new Error("Dispatcher failed")),
            }),
        );
      } else {
        vi.mocked(taskReadyOperation)
          .mockResolvedValueOnce({ status: "claimed" })
          .mockRejectedValueOnce(new Error("Finish failed"));
        if (failure === "disconnected") {
          vi.mocked(taskReadyOperation).mockRejectedValueOnce(new Error("Origin gone"));
        }
      }

      await store.dispatch(reconcileTaskReady({ rpcSessionId: "creator" })).unwrap();

      expect(startKanbanSchedulerDispatcher).toHaveBeenCalledTimes(2);
      expect(taskReadyOperation).toHaveBeenCalledWith("creator", "T0001", "finish", "uncertain");
      expect(taskReadyOperation).toHaveBeenLastCalledWith("creator", "T0002", "finish", "started");
      expect(store.getState().uiPrefs.notifications).toEqual([
        {
          id: "task-ready-T0001",
          type: "warning",
          message: expect.stringContaining(
            failure === "dispatcher" ? "Dispatcher failed" : "Finish failed",
          ),
        },
      ]);
      expect(store.getState().uiPrefs.notifications[0].message).toContain(
        failure === "disconnected" ? "Origin disconnected during handoff." : "use Resume",
      );
    },
  );

  it("does not launch replayed, rejected or foreign requests", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    vi.mocked(taskReadyOperation)
      .mockResolvedValueOnce({ status: "already-consumed" })
      .mockResolvedValueOnce({ status: "rejected", message: "not finalized" });
    await store.dispatch(reconcileTaskReady({ rpcSessionId: "creator" })).unwrap();
    expect(startKanbanSchedulerDispatcher).not.toHaveBeenCalled();
    expect(store.getState().uiPrefs.notifications).toEqual([
      {
        id: "task-ready-T0002",
        type: "warning",
        message: `${tasks[1].path.slice(4)}: autostart rejected. not finalized`,
      },
    ]);
    const callsBeforeForeign = vi.mocked(taskReadyOperation).mock.calls.length;
    store.dispatch(workspaceLoaded({ ...workspace, root: "/foreign" }));
    await store.dispatch(reconcileTaskReady({ rpcSessionId: "creator" })).unwrap();
    expect(startKanbanSchedulerDispatcher).not.toHaveBeenCalled();
    expect(taskReadyOperation).toHaveBeenCalledTimes(callsBeforeForeign);
  });
});
