import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestStore } from "./factories/store";
import {
  makeWorkspaceSummary,
  makeEpicSummary,
  makeTaskSummary,
  makeKanbanMetadata,
} from "./factories/index";
import { notificationDismiss, uiPrefsSlice } from "../store/slices/uiPrefsSlice";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { reconcileTaskReady } from "../features/kanban/events/taskReadyThunks";
import { pendingTaskReady, taskReadyOperation } from "../services/taskReady";
import { scanCurrentWorkspace } from "../services/workspace";
import { startKanbanSchedulerDispatcher } from "../features/kanban/state/kanbanThunks";

vi.mock("../services/taskReady", () => ({
  pendingTaskReady: vi.fn(),
  taskReadyOperation: vi.fn(),
}));
const { launch } = vi.hoisted(() => ({ launch: vi.fn<() => Promise<void>>() }));
vi.mock("../features/kanban/state/kanbanThunks", () => ({
  startKanbanSchedulerDispatcher: vi.fn(
    () => () => Object.assign(Promise.resolve(), { unwrap: launch }),
  ),
}));
const tasks = ["T0001", "T0002"].map((id) =>
  makeTaskSummary({
    id,
    path: `/ws/epics/E0005-test/${id}-created`,
    kanban: makeKanbanMetadata({
      hitlGates: id === "T0001" ? { qaManualSmoke: false, reviewPr: true } : null,
    }),
  }),
);
const workspace = makeWorkspaceSummary({ root: "/ws", epics: [makeEpicSummary({ tasks })] });
vi.mock("../services/workspace", () => ({ scanCurrentWorkspace: vi.fn(async () => workspace) }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(scanCurrentWorkspace).mockResolvedValue(workspace);
  launch.mockReset().mockResolvedValue(undefined);
  vi.mocked(pendingTaskReady).mockResolvedValue(
    tasks.map((task) => ({ eventId: task.id, workspaceRoot: "/ws", taskPath: task.path.slice(4) })),
  );
  vi.mocked(taskReadyOperation).mockImplementation(async (_session, _event, op, outcome) => ({
    status: op === "finish" ? outcome! : "claimed",
    message: "Inspect Kanban session evidence. Never republish; use Resume for a recorded session.",
  }));
});

describe("verified background handoff", () => {
  it("does not claim or launch pre-reset requests, but preserves the normal path for new requests", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    await store
      .dispatch(reconcileTaskReady({ rpcSessionId: "creator", excluded: ["T0001", "T0002"] }))
      .unwrap();
    expect(taskReadyOperation).not.toHaveBeenCalled();
    expect(startKanbanSchedulerDispatcher).not.toHaveBeenCalled();
    await store
      .dispatch(reconcileTaskReady({ rpcSessionId: "creator", excluded: ["T0001"] }))
      .unwrap();
    expect(taskReadyOperation).not.toHaveBeenCalledWith("creator", "T0001", "claim");
    expect(startKanbanSchedulerDispatcher).toHaveBeenCalledOnce();
    expect(taskReadyOperation).toHaveBeenCalledWith("creator", "T0002", "finish", "started");
  });

  it("handles every ticket independently with saved gates, no overrides and no focus changes", async () => {
    const store = createTestStore({
      uiPrefs: {
        ...uiPrefsSlice.getInitialState(),
        notifications: [{ id: "unrelated", type: "info", message: "Unrelated information" }],
        showKanbanStartApprovalOptions: true,
      },
    });
    store.dispatch(workspaceLoaded(workspace));
    const before = store.getState();
    await store.dispatch(reconcileTaskReady({ rpcSessionId: "creator" })).unwrap();
    expect(startKanbanSchedulerDispatcher).toHaveBeenCalledTimes(2);
    expect(startKanbanSchedulerDispatcher).toHaveBeenCalledWith({
      task: tasks[0],
      guidedReady: { rpcSessionId: "creator", eventId: "T0001" },
      sessionOverrides: undefined,
      navigation: { stayInKanban: true },
    });
    expect(startKanbanSchedulerDispatcher).toHaveBeenNthCalledWith(2, {
      task: tasks[1],
      guidedReady: { rpcSessionId: "creator", eventId: "T0002" },
      sessionOverrides: undefined,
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
  it("uses only each live origin's captured selection for every independent ticket", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    const selections = {
      first: { model: { provider: "first", id: "worker" }, thinkingLevel: "high" },
      second: { model: { provider: "second", id: "worker" }, thinkingLevel: "low" },
    };
    vi.mocked(taskReadyOperation).mockImplementation(async (origin, _event, op, outcome) => ({
      status: op === "finish" ? outcome! : "claimed",
      implementationOverrides: selections[origin as keyof typeof selections],
    }));
    for (const rpcSessionId of ["first", "second"] as const) {
      await store.dispatch(reconcileTaskReady({ rpcSessionId })).unwrap();
      for (const task of tasks) {
        expect(startKanbanSchedulerDispatcher).toHaveBeenCalledWith(
          expect.objectContaining({
            task,
            guidedReady: { rpcSessionId, eventId: task.id },
            sessionOverrides: selections[rpcSessionId],
            navigation: { stayInKanban: true },
          }),
        );
      }
    }
    expect(startKanbanSchedulerDispatcher).toHaveBeenCalledTimes(4);
    expect(store.getState().uiPrefs.aiSessionDefaults.implementation.model).toBeNull();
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

  it.each(["session-unavailable", "Finish failed"])(
    "keeps a successful start silent when recording it fails with %s",
    async (error) => {
      const store = createTestStore();
      store.dispatch(workspaceLoaded(workspace));
      vi.mocked(taskReadyOperation).mockImplementation(async (_session, event, op, outcome) => {
        if (event === "T0001" && op === "finish") throw new Error(error);
        return { status: op === "finish" ? outcome! : "claimed" };
      });

      await store.dispatch(reconcileTaskReady({ rpcSessionId: "creator" })).unwrap();

      expect(store.getState().uiPrefs.notifications).toEqual([]);
      expect(launch).toHaveBeenCalledTimes(2);
      expect(
        vi.mocked(startKanbanSchedulerDispatcher).mock.calls.map(([args]) => args.task.id),
      ).toEqual(["T0001", "T0002"]);
      expect(vi.mocked(taskReadyOperation).mock.calls).toEqual([
        ["creator", "T0001", "claim"],
        ["creator", "T0001", "finish", "started"],
        ["creator", "T0002", "claim"],
        ["creator", "T0002", "finish", "started"],
      ]);
    },
  );

  it.each([
    ["Dispatcher failed", "use Resume"],
    ["session-unavailable", "Origin disconnected during handoff."],
  ])(
    "warns and attempts uncertain recovery when startup fails with %s",
    async (error, recovery) => {
      const store = createTestStore();
      store.dispatch(workspaceLoaded(workspace));
      launch.mockRejectedValueOnce(new Error(error));
      if (error === "session-unavailable") {
        vi.mocked(taskReadyOperation)
          .mockResolvedValueOnce({ status: "claimed" })
          .mockRejectedValueOnce(new Error(error));
      }

      await store.dispatch(reconcileTaskReady({ rpcSessionId: "creator" })).unwrap();

      expect(startKanbanSchedulerDispatcher).toHaveBeenCalledTimes(2);
      expect(taskReadyOperation).toHaveBeenNthCalledWith(
        2,
        "creator",
        "T0001",
        "finish",
        "uncertain",
      );
      expect(taskReadyOperation).toHaveBeenLastCalledWith("creator", "T0002", "finish", "started");
      expect(store.getState().uiPrefs.notifications).toEqual([
        {
          id: "task-ready-T0001",
          type: "warning",
          message: expect.stringContaining(
            `autostart uncertain. Failed to start implementation: ${error}.`,
          ),
        },
      ]);
      expect(store.getState().uiPrefs.notifications[0].message).toContain(recovery);
    },
  );

  it("still warns when finish returns a non-started status", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    vi.mocked(taskReadyOperation)
      .mockResolvedValueOnce({ status: "claimed" })
      .mockResolvedValueOnce({ status: "rejected", message: "Outcome rejected." });

    await store.dispatch(reconcileTaskReady({ rpcSessionId: "creator" })).unwrap();

    expect(launch).toHaveBeenCalledTimes(2);
    expect(taskReadyOperation).toHaveBeenLastCalledWith("creator", "T0002", "finish", "started");
    expect(store.getState().uiPrefs.notifications).toEqual([
      {
        id: "task-ready-T0001",
        type: "warning",
        message: `${tasks[0].path.slice(4)}: autostart rejected. Outcome rejected.`,
      },
    ]);
  });

  it("starts each idle candidate once, leaving a skipped ticket available on the next idle", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    const first = {
      eventId: "T0001",
      workspaceRoot: "/ws",
      taskPath: tasks[0].path.slice(4),
      needsProduction: true,
    };
    const second = { ...first, eventId: "T0002", taskPath: tasks[1].path.slice(4) };
    vi.mocked(pendingTaskReady)
      .mockResolvedValueOnce([first, second])
      .mockResolvedValueOnce([first]);
    vi.mocked(taskReadyOperation).mockResolvedValueOnce({ status: "skipped" });
    const reconcile = () =>
      store.dispatch(reconcileTaskReady({ rpcSessionId: "creator", onIdle: true })).unwrap();
    await reconcile();
    expect(taskReadyOperation).toHaveBeenCalledWith("creator", "T0001", "idle-claim");
    expect(launch).toHaveBeenCalledOnce();
    expect(store.getState().uiPrefs.notifications).toEqual([]);
    await reconcile();
    expect(taskReadyOperation).toHaveBeenLastCalledWith("creator", "T0001", "finish", "started");
    expect(launch).toHaveBeenCalledTimes(2);
  });

  it("shows one lost-consent warning naming Kanban Start without claiming or launching", async () => {
    const store = createTestStore();
    const finalized = { ...tasks[0], taskCreationState: "finalized" as const };
    store.dispatch(workspaceLoaded(workspace));
    vi.mocked(scanCurrentWorkspace).mockResolvedValue({
      ...workspace,
      epics: [makeEpicSummary({ tasks: [finalized] })],
    });
    vi.mocked(pendingTaskReady).mockResolvedValue([
      {
        eventId: "publication",
        workspaceRoot: "/ws",
        taskPath: finalized.path.slice(4),
        lostConsent: true,
      },
    ]);
    vi.mocked(taskReadyOperation)
      .mockResolvedValueOnce({ status: "warn" })
      .mockResolvedValueOnce({ status: "skipped" });
    const reconcile = (onIdle: boolean) =>
      store.dispatch(reconcileTaskReady({ rpcSessionId: "creator", onIdle })).unwrap();
    await reconcile(false);
    expect(taskReadyOperation).not.toHaveBeenCalled();
    await reconcile(true);
    expect(store.getState().uiPrefs.notifications).toEqual([
      {
        id: "task-ready-publication",
        type: "warning",
        message: "T0001: Autostart was unavailable. Use Start in Kanban.",
      },
    ]);
    store.dispatch(notificationDismiss("task-ready-publication"));
    await reconcile(true);
    expect(store.getState().uiPrefs.notifications).toEqual([]);
    expect(vi.mocked(taskReadyOperation).mock.calls).toEqual([
      ["creator", "publication", "warn-if-lost"],
      ["creator", "publication", "warn-if-lost"],
    ]);
    expect(launch).not.toHaveBeenCalled();
  });

  it.each([
    { taskCreationState: "creating" as const },
    { taskCreationState: null },
    { taskCreationState: "finalized" as const, statusText: "✅ Done" },
  ])("does not warn for an ineligible or unfinalized ticket: %j", async (state) => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    vi.mocked(scanCurrentWorkspace).mockResolvedValue({
      ...workspace,
      epics: [makeEpicSummary({ tasks: [{ ...tasks[0], ...state }] })],
    });
    vi.mocked(pendingTaskReady).mockResolvedValue([
      {
        eventId: "publication",
        workspaceRoot: "/ws",
        taskPath: tasks[0].path.slice(4),
        lostConsent: true,
      },
    ]);
    await store.dispatch(reconcileTaskReady({ rpcSessionId: "creator", onIdle: true })).unwrap();
    expect(taskReadyOperation).not.toHaveBeenCalled();
    expect(launch).not.toHaveBeenCalled();
    expect(store.getState().uiPrefs.notifications).toEqual([]);
  });

  it("does not start without native consent or start twice after the CLI path claims", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    const request = { eventId: "T0001", workspaceRoot: "/ws", taskPath: tasks[0].path.slice(4) };
    vi.mocked(pendingTaskReady)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([request])
      .mockResolvedValueOnce([{ ...request, needsProduction: true }]);
    const reconcile = (onIdle: boolean) =>
      store.dispatch(reconcileTaskReady({ rpcSessionId: "creator", onIdle })).unwrap();
    await reconcile(true);
    expect(taskReadyOperation).not.toHaveBeenCalled();
    await reconcile(false);
    vi.mocked(taskReadyOperation).mockResolvedValueOnce({ status: "already-consumed" });
    await reconcile(true);
    expect(taskReadyOperation).toHaveBeenLastCalledWith("creator", "T0001", "idle-claim");
    expect(launch).toHaveBeenCalledOnce();
    expect(store.getState().uiPrefs.notifications).toEqual([]);
  });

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
