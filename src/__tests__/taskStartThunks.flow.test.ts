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
it.each(["applied", "rejected", "already-consumed", "uncertain", "live-session"])(
  "does not start an %s request",
  async (status) => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    vi.mocked(taskStartOperation).mockResolvedValue({ status });
    await store.dispatch(reconcileTaskStarts({ workspaceRoot: "/ws" })).unwrap();
    expect(startKanbanSchedulerDispatcher).not.toHaveBeenCalled();
    expect(taskStartOperation).toHaveBeenCalledTimes(1);
    if (status === "live-session") expect(store.getState().uiPrefs.notifications).toEqual([]);
  },
);
it.each([
  ["timely refusal", "rejected", true, 0],
  ["late or untimed refusal", "rejected", undefined, 1],
  ["uncertain outcome", "uncertain", undefined, 1],
] as const)(
  "reports %s as unhealthy, with the right banner count",
  async (_label, status, refusedDuringHelperWait, warnings) => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    vi.mocked(taskStartOperation).mockResolvedValue({ status, refusedDuringHelperWait });
    await expect(
      store.dispatch(reconcileTaskStarts({ workspaceRoot: "/ws" })).unwrap(),
    ).resolves.toBe(false);
    expect(store.getState().uiPrefs.notifications).toHaveLength(warnings);
    expect(startKanbanSchedulerDispatcher).not.toHaveBeenCalled();
  },
);
it("never claims foreign workspace requests", async () => {
  const store = createTestStore();
  store.dispatch(workspaceLoaded(workspace));
  await store.dispatch(reconcileTaskStarts({ workspaceRoot: "/other" })).unwrap();
  expect(taskStartOperation).not.toHaveBeenCalled();
});
it("shows the dispatcher refusal without nested failure prefixes", async () => {
  const store = createTestStore();
  store.dispatch(workspaceLoaded(workspace));
  const message = "Requested thinking level high could not be confirmed; no task input was sent.";
  launch.mockRejectedValue(message);
  await expect(
    store.dispatch(reconcileTaskStarts({ workspaceRoot: "/ws" })).unwrap(),
  ).resolves.toBe(false);
  expect(store.getState().uiPrefs.notifications).toEqual([
    expect.objectContaining({ message: `Task start uncertain. ${message}` }),
  ]);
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
