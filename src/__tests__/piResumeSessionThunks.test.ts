import { beforeEach, describe, expect, it, vi } from "vitest";
import { configureStore, isAction } from "@reduxjs/toolkit";
import { store as rootStore } from "../store/store";
import type { RootState } from "../store/store";
import type { WorkspaceSummary } from "../types";
import type { PiResumeSessionSummary } from "../types/piRpc";
import type { AppDispatch } from "../store/store";
import type { ResumedCockpitState } from "../lib/cockpitResume";
import { deriveResumedCockpitStateFromPiActivity } from "../lib/cockpitResume";
import { inferTaskForResumedPiSession } from "../lib/piSessionTaskInference";
import { piRpcLoadSessionActivity, piRpcSendRawAndWaitForResponsePayload } from "../services/piRpc";
import {
  activityLoaded,
  activityHistoryRequested,
  piRpcSlice,
} from "../features/session-interaction/state/piRpcSlice";
import { sessionActivityLoaded } from "../store/slices/harnessSlice";
import { sessionCleared } from "../store/slices/sessionsSlice";
import { diffRecordsUpserted } from "../store/slices/diffRecordsSlice";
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
vi.mock("../lib/piSessionTaskInference", () => ({ inferTaskForResumedPiSession: vi.fn() }));
vi.mock("../lib/cockpitResume", () => ({ deriveResumedCockpitStateFromPiActivity: vi.fn() }));
vi.mock("../store/thunks/harnessThunks", () => ({
  processTaskActivatedForLivePiRpcSession: vi.fn(() => activationThunk),
}));

const loadHistory = vi.mocked(piRpcLoadSessionActivity);
const inferTask = vi.mocked(inferTaskForResumedPiSession);
const deriveState = vi.mocked(deriveResumedCockpitStateFromPiActivity);
const activateTask = vi.mocked(processTaskActivatedForLivePiRpcSession);
const unwrapActivation = vi.fn<() => Promise<void>>();

// Record the orchestration's dispatch boundary, not the activation thunk's internals.
// Only its dispatch result exposes unwrap; plain action dispatch returns the action.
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
const resumed: ResumedCockpitState = {
  activity: {
    editingNowPath: null,
    currentTurnId: null,
    turns: [
      {
        turnId: "restored-turn",
        cockpitSessionId: 42,
        startedTs: 1000,
        endedTs: 2000,
        status: "complete",
        promptPreview: "Restore my work",
        files: {},
      },
    ],
  },
  diffRecords: [
    {
      id: "restored-diff",
      source: "pi-rpc-tool-result-diff",
      path: "/workspace/notes.md",
      createdTs: 1500,
      before: "before",
      after: "after",
      sessionId: 42,
      rpcSessionId: "rpc-resume",
      turnId: "restored-turn",
      toolCallId: "edit-1",
      toolName: "edit",
    },
  ],
};
const input = {
  dispatch: dispatch as AppDispatch,
  rpcSessionId: "rpc-resume",
  cockpitSessionId: 42,
  session,
  workspace,
  workspaceRoot: "/workspace",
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
  // Query thunks and the pending-read token are bookkeeping, not published history.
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
  expect(deriveState).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.clearAllMocks();
  historyStore = configureStore({ reducer: { piRpc: piRpcSlice.reducer } });
  historyStore.dispatch(piRpcSlice.actions.sessionConnecting(input.rpcSessionId));
  historyStore.dispatch(piRpcSlice.actions.sessionConnected(input.rpcSessionId));
  loadHistory.mockResolvedValue(history);
  inferTask.mockReturnValue(inferredTask);
  deriveState.mockReturnValue(resumed);
  unwrapActivation.mockResolvedValue(undefined);
});

describe("loadSelectedResumeSessionState", () => {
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
      data: { sessionFile: session.path, sessionId: "saved-session" },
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

  it("publishes recorded cockpit activity and exact diffs before awaiting matched task activation", async () => {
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
    expect(dispatched()).toEqual([
      historyAction,
      sessionActivityLoaded({ sessionId: 42, activity: resumed.activity }),
      diffRecordsUpserted(resumed.diffRecords),
      activationThunk,
    ]);

    activation.resolve();
    await loading;

    expect(deriveState).toHaveBeenCalledExactlyOnceWith({
      entries: history.entries,
      sessionId: 42,
      rpcSessionId: input.rpcSessionId,
      workspaceRoot: "/workspace",
    });
    expect(dispatched()).toEqual([
      historyAction,
      sessionActivityLoaded({ sessionId: 42, activity: resumed.activity }),
      diffRecordsUpserted(resumed.diffRecords),
      activationThunk,
    ]);
  });

  it.each([
    { cockpitSessionId: 42, workspaceRoot: null },
    { cockpitSessionId: 0, workspaceRoot: undefined },
  ])(
    "restores activity without diffs and clears unmatched task context for cockpit $cockpitSessionId",
    async ({ cockpitSessionId, workspaceRoot }) => {
      inferTask.mockReturnValue(null);
      deriveState.mockImplementation(() => {
        expect(dispatched()).toEqual([historyAction]);
        return { activity: resumed.activity, diffRecords: [] };
      });

      await loadSelectedResumeSessionState({
        ...input,
        cockpitSessionId,
        workspace: null,
        workspaceRoot,
      });

      expect(inferTask).toHaveBeenCalledExactlyOnceWith({
        workspace: null,
        session,
        entries: history.entries,
      });
      expect(activateTask).not.toHaveBeenCalled();
      expect(unwrapActivation).not.toHaveBeenCalled();
      expect(deriveState).toHaveBeenCalledExactlyOnceWith({
        entries: history.entries,
        sessionId: cockpitSessionId,
        rpcSessionId: input.rpcSessionId,
        workspaceRoot,
      });
      expect(dispatched()).toEqual([
        historyAction,
        sessionActivityLoaded({ sessionId: cockpitSessionId, activity: resumed.activity }),
        sessionCleared(cockpitSessionId),
      ]);
    },
  );

  it("propagates the original history error without dispatching or processing cockpit state", async () => {
    const error = new Error("History unavailable");
    loadHistory.mockRejectedValue(error);

    await expect(loadSelectedResumeSessionState(input)).rejects.toBe(error);

    expect(loadHistory).toHaveBeenCalledExactlyOnceWith(session.path);
    expect(dispatched()).toEqual([]);
    expectNoCockpitWork();
  });

  it("propagates activation rejection while retaining independently published recorded edit facts", async () => {
    const error = new Error("Task activation failed");
    unwrapActivation.mockRejectedValue(error);

    await expect(loadSelectedResumeSessionState(input)).rejects.toBe(error);

    expect(unwrapActivation).toHaveBeenCalledTimes(1);
    expect(dispatched()).toEqual([
      historyAction,
      sessionActivityLoaded({ sessionId: 42, activity: resumed.activity }),
      diffRecordsUpserted(resumed.diffRecords),
      activationThunk,
    ]);
    expect(deriveState).toHaveBeenCalledTimes(1);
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
