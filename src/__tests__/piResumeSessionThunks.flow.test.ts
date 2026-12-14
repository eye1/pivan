import { beforeEach, describe, expect, it, vi } from "vitest";
import { configureStore, isAction } from "@reduxjs/toolkit";
import { store as rootStore } from "../store/store";
import type { RootState } from "../store/store";
import type { WorkspaceSummary } from "../types";
import type { PiResumeSessionSummary } from "../types/piRpc";
import type { AppDispatch } from "../store/store";
import { inferTaskForResumedPiSession } from "../features/session-launch/model/piSessionTaskInference";
import { piRpcLoadSessionActivity, piRpcSendRawAndWaitForResponsePayload } from "../services/piRpc";
import {
  activityLoaded,
  activityHistoryRequested,
  piRpcSlice,
  sessionPathUpdated,
} from "../features/session-interaction/state/piRpcSlice";
import { sessionCleared } from "../store/slices/sessionsSlice";
import { processTaskActivatedForLivePiRpcSession } from "../store/thunks/harnessThunks";
import {
  forkAndPublishSessionHistory,
  loadSelectedResumeSessionState,
  publishResumedSessionHistory,
} from "../store/thunks/piResumeSessionThunks";

it("publishes compact outside-tail operators from same-native recovery without inventing initial provenance", () => {
  const store = configureStore({ reducer: { piRpc: piRpcSlice.reducer } });
  store.dispatch(piRpcSlice.actions.sessionConnecting("recovered"));
  const operator = {
    type: "compact" as const,
    id: "old-user",
    originalType: "user-input",
    title: "User",
    ts: 1,
    operatorKey: "key",
    hydrateRef: { sessionPath: "/saved.jsonl", messageId: "user" },
  };
  expect(
    publishResumedSessionHistory({
      dispatch: store.dispatch as AppDispatch,
      rpcSessionId: "recovered",
      history: {
        sessionPath: "/saved.jsonl",
        entries: [{ type: "text", delta: "recent", ts: 2 }],
        operatorEntries: [operator],
      },
    }),
  ).toBe(true);
  expect(store.getState().piRpc.sessions.recovered.activityLog[0]).toMatchObject(operator);
  expect(store.getState().piRpc.sessions.recovered.activityLog[0]).not.toHaveProperty(
    "initialPrompt",
  );
});

const activationThunk = vi.hoisted(() => vi.fn());

vi.mock("../services/piRpc", () => ({
  piRpcLoadSessionActivity: vi.fn(),
  piRpcSendRawAndWaitForResponsePayload: vi.fn(),
}));
vi.mock("../features/session-launch/model/piSessionTaskInference", () => ({
  inferTaskForResumedPiSession: vi.fn(),
}));
vi.mock("../store/thunks/harnessThunks", () => ({
  processTaskActivatedForLivePiRpcSession: vi.fn(() => activationThunk),
}));

const loadHistory = vi.mocked(piRpcLoadSessionActivity);
const inferTask = vi.mocked(inferTaskForResumedPiSession);
const activateTask = vi.mocked(processTaskActivatedForLivePiRpcSession);
const unwrapActivation = vi.fn<() => Promise<void>>();

let historyStore = configureStore({ reducer: { piRpc: piRpcSlice.reducer } });
const dispatch = vi.fn((action: unknown): unknown => {
  if (action === activationThunk) return { unwrap: unwrapActivation };
  if (typeof action === "function")
    return (action as (dispatch: AppDispatch, getState: () => RootState) => unknown)(
      dispatch as AppDispatch,
      () => ({ ...rootStore.getState(), ...historyStore.getState() }),
    );
  if (isAction(action)) historyStore.dispatch(action);
  return action;
});

const session: PiResumeSessionSummary = {
  id: "saved-session",
  path: "/sessions/requested.jsonl",
  label: "Resume task",
  timestamp: "2026-09-18T12:00:00Z",
};
const workspace: WorkspaceSummary = { root: "/workspace", epics: [], repos: [] };
const history: Awaited<ReturnType<typeof piRpcLoadSessionActivity>> = {
  sessionPath: session.path,
  activityRange: {
    sessionId: "saved-session",
    stopMessageId: null,
    complete: true,
    startMs: 1000,
    endMs: 2000,
    activityCount: 2,
  },
  entries: [{ type: "user-input", text: "Restore my work", ts: 1000 }],
};
const inferredTask: NonNullable<ReturnType<typeof inferTaskForResumedPiSession>> = {
  taskPath: "/workspace/epics/E0005-pivan/T0945-resume",
  task: {
    id: "T0945",
    slug: "resume",
    path: "/workspace/epics/E0005-pivan/T0945-resume",
    hasChecklist: true,
    statusText: "In progress",
    progressText: null,
    progressPercent: null,
    lock: null,
  },
  source: "explicit-task-path",
};
const input = {
  dispatch: dispatch as AppDispatch,
  rpcSessionId: "rpc-resume",
  cockpitSessionId: 42,
  session,
  workspace,
};
const historyAction = activityLoaded({
  sessionId: input.rpcSessionId,
  entries: history.entries,
  sessionPath: history.sessionPath,
  activityRange: history.activityRange,
  requestId: expect.any(String),
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

function dispatched() {
  return dispatch.mock.calls
    .map(([action]) => action)
    .filter(
      (action) =>
        action === activationThunk ||
        (typeof action !== "function" && !activityHistoryRequested.match(action)),
    );
}

function expectNoCockpitWork() {
  expect(inferTask).not.toHaveBeenCalled();
  expect(activateTask).not.toHaveBeenCalled();
  expect(unwrapActivation).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.clearAllMocks();
  historyStore = configureStore({ reducer: { piRpc: piRpcSlice.reducer } });
  historyStore.dispatch(piRpcSlice.actions.sessionConnecting(input.rpcSessionId));
  historyStore.dispatch(piRpcSlice.actions.sessionConnected(input.rpcSessionId));
  loadHistory.mockResolvedValue(history);
  inferTask.mockReturnValue(inferredTask);
  unwrapActivation.mockResolvedValue(undefined);
});

describe("loadSelectedResumeSessionState", () => {
  it("leaves the source path and activity untouched when the fork picker is cancelled", async () => {
    const send = vi.mocked(piRpcSendRawAndWaitForResponsePayload);
    historyStore.dispatch(
      sessionPathUpdated({ sessionId: input.rpcSessionId, sessionPath: session.path }),
    );
    const before = historyStore.getState().piRpc.sessions[input.rpcSessionId];
    send.mockResolvedValueOnce({
      sessionId: input.rpcSessionId,
      command: "fork",
      success: true,
      data: { cancelled: true },
    });
    expect(
      await forkAndPublishSessionHistory({ ...input, entryId: "m-cut", isCurrent: () => true }),
    ).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
    expect(loadHistory).not.toHaveBeenCalled();
    expect(historyStore.getState().piRpc.sessions[input.rpcSessionId]).toBe(before);
  });

  it("loads the confirmed fork path only after native success and rejects late fork history", async () => {
    const send = vi.mocked(piRpcSendRawAndWaitForResponsePayload);
    send.mockResolvedValueOnce({
      sessionId: input.rpcSessionId,
      command: "fork",
      success: true,
      data: { cancelled: false },
    });
    send.mockResolvedValueOnce({
      sessionId: input.rpcSessionId,
      command: "get_state",
      success: true,
      data: {
        sessionFile: session.path,
        sessionId: "saved-session",
        forkedFromSessionFile: "/sessions/source.jsonl",
      },
    });
    const pending = deferred<typeof history>();
    loadHistory.mockReturnValueOnce(pending.promise);
    let current = true;
    const fork = forkAndPublishSessionHistory({
      ...input,
      entryId: "m-cut",
      isCurrent: () => current,
    });
    await vi.waitFor(() => expect(loadHistory).toHaveBeenCalledWith(session.path));
    expect(send.mock.calls[0][2]).toEqual(["fork", "session_branch"]);
    expect(send.mock.calls[1][2]).toEqual(["get_state"]);
    expect(historyStore.getState().piRpc.sessions[input.rpcSessionId]).toMatchObject({
      activeSessionPath: session.path,
      forkedFromSessionFile: "/sessions/source.jsonl",
    });
    current = false;
    pending.resolve(history);
    expect(await fork).toBeNull();
    expect(dispatched().filter(activityLoaded.match)).toEqual([]);
    expectNoCockpitWork();
  });
  it("rejects foreign returned paths and superseded reads before publishing any cockpit facts", async () => {
    const before = historyStore.getState().piRpc.sessions[input.rpcSessionId].activityLog;
    loadHistory.mockResolvedValue({ ...history, sessionPath: "/foreign.jsonl" });
    await loadSelectedResumeSessionState(input);
    expect(historyStore.getState().piRpc.sessions[input.rpcSessionId].activityLog).toEqual(before);
    expectNoCockpitWork();
    dispatch.mockClear();
    const pending = deferred<typeof history>();
    loadHistory.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(history);
    const old = loadSelectedResumeSessionState(input);
    await loadSelectedResumeSessionState(input);
    const publishedCount = dispatched().filter(activityLoaded.match).length;
    pending.resolve({ ...history, entries: [{ type: "text", delta: "obsolete", ts: 3000 }] });
    await old;
    expect(dispatched().filter(activityLoaded.match)).toHaveLength(publishedCount);
    expect(historyStore.getState().piRpc.sessions[input.rpcSessionId].activityRange).toEqual(
      history.activityRange,
    );
  });
  it("publishes no history while pending, then atomically publishes the requested path and range", async () => {
    const pending = deferred<typeof history>();
    loadHistory.mockReturnValue(pending.promise);

    const loading = loadSelectedResumeSessionState({ ...input, cockpitSessionId: undefined });

    expect(loadHistory).toHaveBeenCalledExactlyOnceWith(session.path);
    expect(dispatched()).toEqual([]);
    expectNoCockpitWork();

    pending.resolve(history);
    await loading;
    expect(dispatched()).toEqual([historyAction]);
    expectNoCockpitWork();
  });

  it.each([undefined, null])(
    "loads only RPC history for cockpit ID %s",
    async (cockpitSessionId) => {
      await loadSelectedResumeSessionState({ ...input, cockpitSessionId });

      expect(loadHistory).toHaveBeenCalledExactlyOnceWith(session.path);
      expect(dispatched()).toEqual([historyAction]);
      expectNoCockpitWork();
    },
  );

  it("publishes history before awaiting matched task activation", async () => {
    const activation = deferred<void>();
    const activationStarted = deferred<void>();
    unwrapActivation.mockImplementation(() => {
      activationStarted.resolve();
      return activation.promise;
    });

    const loading = loadSelectedResumeSessionState(input);
    await activationStarted.promise;

    expect(inferTask).toHaveBeenCalledExactlyOnceWith({
      workspace,
      session,
      entries: history.entries,
    });
    expect(activateTask).toHaveBeenCalledExactlyOnceWith({
      sessionId: 42,
      taskPath: inferredTask.taskPath,
    });
    expect(unwrapActivation).toHaveBeenCalledTimes(1);
    expect(dispatched()).toEqual([historyAction, activationThunk]);

    activation.resolve();
    await loading;
    expect(dispatched()).toEqual([historyAction, activationThunk]);
  });

  it.each([42, 0])("clears unmatched task context for cockpit %s", async (cockpitSessionId) => {
    inferTask.mockReturnValue(null);

    await loadSelectedResumeSessionState({ ...input, cockpitSessionId, workspace: null });

    expect(inferTask).toHaveBeenCalledExactlyOnceWith({
      workspace: null,
      session,
      entries: history.entries,
    });
    expect(activateTask).not.toHaveBeenCalled();
    expect(unwrapActivation).not.toHaveBeenCalled();
    expect(dispatched()).toEqual([historyAction, sessionCleared(cockpitSessionId)]);
  });

  it("propagates the original history error without dispatching or processing cockpit state", async () => {
    const error = new Error("History unavailable");
    loadHistory.mockRejectedValue(error);

    await expect(loadSelectedResumeSessionState(input)).rejects.toBe(error);

    expect(loadHistory).toHaveBeenCalledExactlyOnceWith(session.path);
    expect(dispatched()).toEqual([]);
    expectNoCockpitWork();
  });

  it("propagates activation rejection while retaining the published history", async () => {
    const error = new Error("Task activation failed");
    unwrapActivation.mockRejectedValue(error);

    await expect(loadSelectedResumeSessionState(input)).rejects.toBe(error);

    expect(unwrapActivation).toHaveBeenCalledTimes(1);
    expect(dispatched()).toEqual([historyAction, activationThunk]);
  });

  it("rejects a late history completion after the originating launch lifetime is cancelled", async () => {
    const pending = deferred<typeof history>();
    loadHistory.mockReturnValue(pending.promise);
    let current = true;
    const loading = loadSelectedResumeSessionState({ ...input, isCurrent: () => current });
    current = false;
    pending.resolve(history);
    await loading;
    expect(dispatched()).toEqual([]);
    expectNoCockpitWork();
  });
});
