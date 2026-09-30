import { beforeEach, expect, it, vi } from "vitest";
import { createTestStore } from "./factories/store";
import {
  makeWorkspaceSummary,
  makeEpicSummary,
  makeTaskSummary,
  makeKanbanMetadata,
} from "./factories/index";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { reconcileTaskStarts } from "../features/kanban/events/taskStartThunks";
import { pendingTaskStarts, taskStartOperation } from "../services/taskStart";
import { startKanbanSchedulerDispatcher } from "../features/kanban/state/kanbanThunks";
vi.mock("../services/taskStart", () => ({
  pendingTaskStarts: vi.fn(),
  taskStartOperation: vi.fn(),
}));
const { launch } = vi.hoisted(() => ({ launch: vi.fn<() => Promise<void>>() }));
vi.mock("../features/kanban/state/kanbanThunks", () => ({
  startKanbanSchedulerDispatcher: vi.fn(
    () => () => Object.assign(Promise.resolve(), { unwrap: launch }),
  ),
}));
const gates = { qaManualSmoke: true, reviewPr: true, deployRelease: true };
const task = makeTaskSummary({
  path: "/ws/epics/E0005-test/T0002-target",
  kanban: makeKanbanMetadata({ hitlGates: gates }),
});
const workspace = makeWorkspaceSummary({
  root: "/ws",
  epics: [makeEpicSummary({ tasks: [task] })],
});
vi.mock("../services/workspace", () => ({ scanCurrentWorkspace: vi.fn(async () => workspace) }));
beforeEach(() => {
  vi.clearAllMocks();
  launch.mockReset().mockResolvedValue(undefined);
  vi.mocked(pendingTaskStarts).mockResolvedValue([
    { id: "request-1", workspaceRoot: "/ws", rpcSessionId: "caller" },
  ]);
  vi.mocked(taskStartOperation).mockImplementation(async (_claim, operation, outcome) => ({
    status: operation === "finish" ? outcome! : "claimed",
    taskPath: task.path,
  }));
});
it("launches a named target independently with its saved gates and no navigation or creator receipt", async () => {
  const store = createTestStore();
  store.dispatch(workspaceLoaded(workspace));
  const before = store.getState();
  await store.dispatch(reconcileTaskStarts({ workspaceRoot: "/ws" })).unwrap();
  expect(startKanbanSchedulerDispatcher).toHaveBeenCalledExactlyOnceWith({
    task,
    taskStartClaim: { sessionId: "caller", requestId: "request-1" },
    hitlGates: gates,
    navigation: { stayInKanban: true },
  });
  expect(taskStartOperation).toHaveBeenLastCalledWith(
    { sessionId: "caller", requestId: "request-1" },
    "finish",
    "started",
  );
  expect(store.getState().selection).toEqual(before.selection);
  expect(store.getState().tabs).toEqual(before.tabs);
  expect(store.getState().harness.liveCockpitSessionId).toEqual(
    before.harness.liveCockpitSessionId,
  );
});
it.each(["applied", "checking", "evidence-recorded", "rejected", "already-consumed", "uncertain"])(
  "does not start an %s request",
  async (status) => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    const before = store.getState();
    // Native same-worker continuation shares this applied acknowledgment route.
    // Native/disk tests prove authority; this connected store test proves no launch
    // or navigation/worker-identity effects from reconciliation.
    vi.mocked(taskStartOperation).mockResolvedValue({ status, taskPath: task.path });
    await store.dispatch(reconcileTaskStarts({ workspaceRoot: "/ws" })).unwrap();
    expect(startKanbanSchedulerDispatcher).not.toHaveBeenCalled();
    expect(taskStartOperation).toHaveBeenCalledExactlyOnceWith(
      { sessionId: "caller", requestId: "request-1" },
      "claim",
    );
    expect(store.getState().selection).toEqual(before.selection);
    expect(store.getState().tabs).toEqual(before.tabs);
    expect(store.getState().harness).toEqual(before.harness);
    expect(store.getState().sessions).toEqual(before.sessions);
  },
);
it("explains missing source setup for rejected local checks with the affected task path", async () => {
  const store = createTestStore();
  store.dispatch(workspaceLoaded(workspace));
  const before = store.getState();
  vi.mocked(pendingTaskStarts).mockResolvedValue([
    {
      id: "check-1",
      workspaceRoot: "/ws",
      rpcSessionId: "caller",
      kind: "check",
      taskPath: task.path,
    },
  ]);
  vi.mocked(taskStartOperation).mockResolvedValue({
    status: "rejected",
    message: "Missing task-owned source alias; run task-source-setup",
  });
  await store.dispatch(reconcileTaskStarts({ workspaceRoot: "/ws" })).unwrap();
  expect(startKanbanSchedulerDispatcher).not.toHaveBeenCalled();
  expect(store.getState().selection).toEqual(before.selection);
  expect(store.getState().tabs).toEqual(before.tabs);
  expect(store.getState().harness).toEqual(before.harness);
  expect(store.getState().sessions).toEqual(before.sessions);
  expect(store.getState().uiPrefs.notifications[0]).toMatchObject({
    id: "task-start-check-1",
    type: "warning",
  });
  expect(store.getState().uiPrefs.notifications[0].message).toContain(
    "Local check rejected. The local check did not start",
  );
  expect(store.getState().uiPrefs.notifications[0].message).toContain(
    "no validation evidence was recorded",
  );
  expect(store.getState().uiPrefs.notifications[0].message).toContain(
    `pivan-harness task-source-setup "${task.path}"`,
  );
  expect(store.getState().uiPrefs.notifications[0].message).toContain(
    "retry the intended local check under the same task authority",
  );
});

it("uses a truthful placeholder when a missing-source local check has no task path", async () => {
  const store = createTestStore();
  store.dispatch(workspaceLoaded(workspace));
  vi.mocked(pendingTaskStarts).mockResolvedValue([
    { id: "check-2", workspaceRoot: "/ws", rpcSessionId: "caller", kind: "check" },
  ]);
  vi.mocked(taskStartOperation).mockResolvedValue({
    status: "rejected",
    message: "Missing task source alias; run task-source-setup first",
  });
  await store.dispatch(reconcileTaskStarts({ workspaceRoot: "/ws" })).unwrap();
  expect(startKanbanSchedulerDispatcher).not.toHaveBeenCalled();
  expect(store.getState().uiPrefs.notifications[0].message).toContain(
    "pivan-harness task-source-setup <task-path>",
  );
  expect(store.getState().uiPrefs.notifications[0].message).toContain("the affected task");
});

it("keeps the generic retained-evidence warning for non-check rejections", async () => {
  const store = createTestStore();
  store.dispatch(workspaceLoaded(workspace));
  vi.mocked(pendingTaskStarts).mockResolvedValue([
    { id: "recover-1", workspaceRoot: "/ws", rpcSessionId: "caller", kind: "recover" },
  ]);
  vi.mocked(taskStartOperation).mockResolvedValue({ status: "rejected" });
  await store.dispatch(reconcileTaskStarts({ workspaceRoot: "/ws" })).unwrap();
  expect(startKanbanSchedulerDispatcher).not.toHaveBeenCalled();
  expect(store.getState().uiPrefs.notifications[0].message).toBe(
    "Same-worker repair rejected. Inspect retained request/target session evidence; never blindly retry.",
  );
});

it("never claims foreign workspace requests", async () => {
  const store = createTestStore();
  store.dispatch(workspaceLoaded(workspace));
  await store.dispatch(reconcileTaskStarts({ workspaceRoot: "/other" })).unwrap();
  expect(taskStartOperation).not.toHaveBeenCalled();
});
it("records unknown startup without replay or affecting the calling worker", async () => {
  const store = createTestStore();
  store.dispatch(workspaceLoaded(workspace));
  launch.mockRejectedValue(new Error("RPC outcome unknown"));
  await store.dispatch(reconcileTaskStarts({ workspaceRoot: "/ws" })).unwrap();
  expect(taskStartOperation).toHaveBeenLastCalledWith(
    { sessionId: "caller", requestId: "request-1" },
    "finish",
    "uncertain",
  );
  expect(startKanbanSchedulerDispatcher).toHaveBeenCalledOnce();
});
