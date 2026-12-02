import type { PiResumeSessionSummary } from "../../types/piRpc";
import type { PiSessionHistory } from "../../shared/piActivity";
import type { WorkspaceSummary } from "../../types";
import type { AppDispatch } from "../store";
import {
  piRpcLoadSessionActivity,
  piRpcSendRawAndWaitForResponsePayload,
} from "../../services/piRpc";
import {
  activityLoaded,
  activityHistoryRequested,
  sessionPathUpdated,
} from "../../features/session-interaction/state/piRpcSlice";
import { selectSessionActivityHistoryRequestIsCurrent } from "../../features/session-interaction/state/piRpcSelectors";
import { sessionCleared } from "../slices/sessionsSlice";
import { inferTaskForResumedPiSession } from "../../lib/piSessionTaskInference";
import { processTaskActivatedForLivePiRpcSession } from "./harnessThunks";

function beginSessionHistoryRead(
  dispatch: AppDispatch,
  sessionId: string,
  sessionPath: string,
  stopMessageId?: string,
): string {
  const requestId = crypto.randomUUID();
  dispatch(activityHistoryRequested({ sessionId, requestId, sessionPath, stopMessageId }));
  return requestId;
}

function sessionHistoryReadIsCurrent(
  dispatch: AppDispatch,
  sessionId: string,
  requestId: string,
): boolean {
  return dispatch((_dispatch, getState) =>
    selectSessionActivityHistoryRequestIsCurrent(getState(), sessionId, requestId),
  );
}

/** Publish already-read history for either resume route; task assignment stays with the caller. */
export function publishResumedSessionHistory({
  dispatch,
  rpcSessionId,
  history,
  requestId,
}: {
  dispatch: AppDispatch;
  rpcSessionId: string;
  history: PiSessionHistory;
  requestId?: string;
}): boolean {
  // Recovery/initial Kanban publication is already fenced by its native/start
  // owner. Async display reads supply their token from before the read.
  const token =
    requestId ??
    beginSessionHistoryRead(
      dispatch,
      rpcSessionId,
      history.sessionPath,
      history.activityRange?.stopMessageId ?? undefined,
    );
  if (!sessionHistoryReadIsCurrent(dispatch, rpcSessionId, token)) return false;
  dispatch(
    activityLoaded({
      sessionId: rpcSessionId,
      entries: [...(history.operatorEntries ?? []), ...history.entries],
      sessionPath: history.sessionPath,
      activityRange: history.activityRange,
      requestId: token,
    }),
  );

  return dispatch(
    (_dispatch, getState) =>
      getState().piRpc.sessions[rpcSessionId]?.activityHistoryRequest === undefined,
  );
}

/** User-requested fork: publish only history from the confirmed resulting identity. */
export async function forkAndPublishSessionHistory({
  dispatch,
  rpcSessionId,
  entryId,
  isCurrent,
}: {
  dispatch: AppDispatch;
  rpcSessionId: string;
  entryId: string;
  isCurrent: () => boolean;
}): Promise<string | null> {
  if (!isCurrent()) return null;
  const fork = await piRpcSendRawAndWaitForResponsePayload(
    rpcSessionId,
    JSON.stringify({ type: "session_branch", entryId, id: crypto.randomUUID() }),
    ["fork", "session_branch"],
  );
  if (!isCurrent()) return null;
  if (fork.success === false) throw new Error("Pi rejected the session fork.");
  if ((fork.data as { cancelled?: boolean } | undefined)?.cancelled) return null;
  const snapshot = await piRpcSendRawAndWaitForResponsePayload(
    rpcSessionId,
    JSON.stringify({ type: "get_state", id: crypto.randomUUID() }),
    ["get_state"],
  );
  if (!isCurrent()) return null;
  if (snapshot.success === false) throw new Error("Pi could not read the fork identity.");
  const identity = snapshot.data as { sessionFile?: string; sessionId?: string } | undefined;
  const path = identity?.sessionFile;
  if (!path) throw new Error("Pi returned no saved fork path.");
  dispatch(
    sessionPathUpdated({
      sessionId: rpcSessionId,
      sessionPath: path,
      savedSessionId: identity?.sessionId,
    }),
  );
  const requestId = beginSessionHistoryRead(dispatch, rpcSessionId, path);
  const history = await piRpcLoadSessionActivity(path);
  if (!isCurrent() || !sessionHistoryReadIsCurrent(dispatch, rpcSessionId, requestId)) return null;
  return publishResumedSessionHistory({ dispatch, rpcSessionId, history, requestId }) ? path : null;
}

export async function loadSelectedResumeSessionState({
  dispatch,
  rpcSessionId,
  cockpitSessionId,
  session,
  workspace,
  isCurrent = () => true,
}: {
  dispatch: AppDispatch;
  rpcSessionId: string;
  cockpitSessionId?: number | null;
  session: PiResumeSessionSummary;
  workspace: WorkspaceSummary | null;
  isCurrent?: () => boolean;
}): Promise<void> {
  const requestId = beginSessionHistoryRead(dispatch, rpcSessionId, session.path);
  const history = await piRpcLoadSessionActivity(session.path);
  if (!isCurrent() || !sessionHistoryReadIsCurrent(dispatch, rpcSessionId, requestId)) return;
  if (!publishResumedSessionHistory({ dispatch, rpcSessionId, history, requestId })) return;
  if (cockpitSessionId === null || cockpitSessionId === undefined) return;

  const inferredTask = inferTaskForResumedPiSession({
    workspace,
    session,
    entries: history.entries,
  });
  if (inferredTask) {
    await dispatch(
      processTaskActivatedForLivePiRpcSession({
        sessionId: cockpitSessionId,
        taskPath: inferredTask.taskPath,
      }),
    ).unwrap();
  } else {
    dispatch(sessionCleared(cockpitSessionId));
  }
}
