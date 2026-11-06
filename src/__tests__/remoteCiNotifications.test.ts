import { expect, it, vi } from "vitest";
import { listenForNotificationSessions } from "../app/events/remoteCiNotifications";
import {
  onRemoteCiNotificationSession,
  type RemoteCiNotificationSession,
} from "../services/remoteCiMonitor";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { createTestStore, makePivanWorkspaceWithTasks, makeKanbanTaskScenario } from "./factories";
import { routePiCommand } from "../shared/pi";

vi.mock("../services/remoteCiMonitor", () => ({ onRemoteCiNotificationSession: vi.fn() }));

it("retired readiness cannot send a prompt or enable historical notification effects", () => {
  expect(routePiCommand("/ci-notifications-ready")).toEqual({
    type: "error",
    message: "Task-history CI notifications retired. Inspect protected-branch CI details.",
  });
});

it("registers a background recipient without changing navigation or task outcomes and rejects disposed/foreign facts", async () => {
  const store = createTestStore();
  const workspace = makePivanWorkspaceWithTasks([makeKanbanTaskScenario()]);
  store.dispatch(workspaceLoaded(workspace));
  let receive: (fact: RemoteCiNotificationSession) => void = () => {};
  const unlisten = vi.fn();
  vi.mocked(onRemoteCiNotificationSession).mockImplementation(async (callback) => {
    receive = callback;
    return unlisten;
  });
  const dispose = listenForNotificationSessions(store.dispatch, store.getState);
  const before = store.getState();
  const fact = {
    workspaceRoot: workspace.root,
    rpcSessionId: "background",
    cockpitSessionId: 41,
    taskPath: workspace.epics[0].tasks[0].path,
    history: "/exact/history.jsonl",
    label: "Original name",
  };
  receive({ ...fact, workspaceRoot: "/foreign" });
  expect(store.getState()).toEqual(before);
  receive(fact);
  const after = store.getState();
  expect(after.selection).toEqual(before.selection);
  expect(after.tabs).toEqual(before.tabs);
  expect(after.uiPrefs).toEqual(before.uiPrefs);
  expect(after.workspace).toEqual(before.workspace);
  expect(after.harness.liveCockpitSessionId).toBe(before.harness.liveCockpitSessionId);
  expect(after.harness.piRpcSessionIdByCockpitId[41]).toBe("background");
  expect(after.piRpc.sessions.background.activeSessionPath).toBe(fact.history);
  expect(after.sessions.byId[41].taskPath).toBe(fact.taskPath);
  dispose();
  receive({ ...fact, rpcSessionId: "late", cockpitSessionId: 42 });
  expect(store.getState()).toEqual(after);
  await Promise.resolve();
  expect(unlisten).toHaveBeenCalledOnce();
});
