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
import type { TaskStartResult } from "../services/taskStart";
vi.mock("../services/taskStart", () => ({
  pendingTaskStarts: vi.fn(),
  taskStartOperation: vi.fn(),
}));
const { launch } = vi.hoisted(() => ({ launch: vi.fn<() => Promise<void>>() }));
vi.mock("../features/kanban/state/kanbanThunks", () => {
  const thunk = () => () => Object.assign(Promise.resolve(), { unwrap: launch });
  return {
    startKanbanSchedulerDispatcher: vi.fn(thunk),
    resumeKanbanSchedulerDispatcher: vi.fn(thunk),
    startKanbanSideSession: vi.fn(thunk),
  };
});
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
function answer(claimed: Partial<TaskStartResult>, finished: string) {
  vi.mocked(taskStartOperation).mockImplementation(async (_claim, operation) => ({
    status: operation === "finish" ? finished : "claimed",
    taskPath: task.path,
    ...claimed,
  }));
}

async function notificationsAfterReconcile() {
  const store = createTestStore();
  store.dispatch(workspaceLoaded(workspace));
  await expect(
    store.dispatch(reconcileTaskStarts({ workspaceRoot: "/ws" })).unwrap(),
  ).resolves.toBe(false);
  expect(store.getState().uiPrefs.workspaceError).toBeNull();
  return store.getState().uiPrefs.notifications.map((notification) => notification.message);
}

it.each([
  [undefined, "T0002 did not start: No.", "T0002 may not have started: No."],
  ["resume", "T0002 did not resume: No.", "T0002 may not have resumed: No."],
  ["review", "T0002 review did not start: No.", "T0002 review may not have started: No."],
  [
    "friction",
    "T0002 friction check did not start: No.",
    "T0002 friction check may not have started: No.",
  ],
] as const)("shows one message for a failed %s request", async (action, refused, unsure) => {
  launch.mockRejectedValue(action === "review" ? { message: "No." } : "No.");
  answer({ action }, "skipped");
  expect(await notificationsAfterReconcile()).toEqual([refused]);
  expect(taskStartOperation).toHaveBeenLastCalledWith(
    { sessionId: "caller", requestId: "request-1" },
    "finish",
    "skipped",
  );
  answer({ action }, "uncertain");
  const [message] = await notificationsAfterReconcile();
  expect(message).toMatch(`${unsure} Check its session before`);
  expect(launch).toHaveBeenCalledTimes(2);
});

it.each([
  [undefined, "T0002 did not start: Outside this epic."],
  ["approve-chain", "T0002 chain was not approved: Outside this epic."],
] as const)("names the task in a %s request refused at claim", async (action, expected) => {
  vi.mocked(taskStartOperation).mockResolvedValue({
    status: "rejected",
    taskPath: task.path,
    action,
    message: "Outside this epic.",
  });
  expect(await notificationsAfterReconcile()).toEqual([expected]);
});
