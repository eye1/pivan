import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceSummary } from "../types";
import type { PiResumeSessionSummary } from "../types/piRpc";
import type { AppDispatch } from "../store/store";
import type { ResumedCockpitState } from "../lib/cockpitResume";
import { deriveResumedCockpitStateFromPiActivity } from "../lib/cockpitResume";
import { inferTaskForResumedPiSession } from "../lib/piSessionTaskInference";
import { piRpcLoadSessionActivity } from "../services/piRpc";
import { activityLoaded } from "../features/session-interaction/state/piRpcSlice";
import { sessionActivityLoaded } from "../store/slices/harnessSlice";
import { sessionCleared } from "../store/slices/sessionsSlice";
import { diffRecordsUpserted } from "../store/slices/diffRecordsSlice";
import { processTaskActivatedForLivePiRpcSession } from "../store/thunks/harnessThunks";
import { loadSelectedResumeSessionState } from "../store/thunks/piResumeSessionThunks";

const activationThunk = vi.hoisted(() => vi.fn());

vi.mock("../services/piRpc", () => ({ piRpcLoadSessionActivity: vi.fn() }));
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
const dispatch = vi.fn((action: unknown) =>
  action === activationThunk ? { unwrap: unwrapActivation } : action,
);

const session: PiResumeSessionSummary = {
  id: "saved-session",
  path: "/sessions/requested.jsonl",
  label: "Resume task",
  timestamp: "2026-09-18T12:00:00Z",
};
const workspace: WorkspaceSummary = { root: "/workspace", epics: [], repos: [] };
const history: Awaited<ReturnType<typeof piRpcLoadSessionActivity>> = {
  sessionPath: "/sessions/returned.jsonl",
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
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

function dispatched() {
  return dispatch.mock.calls.map(([action]) => action);
}

function expectNoCockpitWork() {
  expect(inferTask).not.toHaveBeenCalled();
  expect(activateTask).not.toHaveBeenCalled();
  expect(unwrapActivation).not.toHaveBeenCalled();
  expect(deriveState).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.clearAllMocks();
  loadHistory.mockResolvedValue(history);
  inferTask.mockReturnValue(inferredTask);
  deriveState.mockReturnValue(resumed);
  unwrapActivation.mockResolvedValue(undefined);
});

describe("loadSelectedResumeSessionState", () => {
  it("does no work while history is pending, then publishes the returned history path", async () => {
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
