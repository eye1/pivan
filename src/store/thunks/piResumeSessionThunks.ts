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
import { sessionActivityLoaded } from "../slices/harnessSlice";
import { sessionCleared } from "../slices/sessionsSlice";
import { diffRecordsUpserted } from "../slices/diffRecordsSlice";
import { deriveResumedCockpitStateFromPiActivity } from "../../lib/cockpitResume";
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
  cockpitSessionId,
  history,
  workspaceRoot,
  requestId,
}: {
  dispatch: AppDispatch;
  rpcSessionId: string;
  cockpitSessionId?: number | null;
  history: PiSessionHistory;
  workspaceRoot?: string | null;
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

  const accepted = dispatch(
    (_dispatch, getState) =>
      getState().piRpc.sessions[rpcSessionId]?.activityHistoryRequest === undefined,
  );
  if (!accepted) return false;
  if (cockpitSessionId === null || cockpitSessionId === undefined) return true;

  // Recorded edits are session facts, independent of inferred-task artifact IO.
  // Publish them now: slow task reads must not leave a valid resumed Diff empty.
  const resumed = deriveResumedCockpitStateFromPiActivity({
    // Transcript display stays bounded; recorded edits may precede that window.
    entries: history.editEntries ?? history.entries,
    sessionId: cockpitSessionId,
    rpcSessionId,
    workspaceRoot,
  });
  dispatch(
    sessionActivityLoaded({
      sessionId: cockpitSessionId,
      activity: resumed.activity,
    }),
  );
  if (resumed.diffRecords.length > 0) {
    dispatch(diffRecordsUpserted(resumed.diffRecords));
  }
  return true;
}

/** User-requested fork: publish only history from the confirmed resulting identity. */
export async function forkAndPublishSessionHistory({
  dispatch,
  rpcSessionId,
  cockpitSessionId,
  entryId,
  workspaceRoot,
  isCurrent,
}: {
  dispatch: AppDispatch;
  rpcSessionId: string;
  cockpitSessionId?: number | null;
  entryId: string;
  workspaceRoot?: string | null;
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
  return publishResumedSessionHistory({
    dispatch,
    rpcSessionId,
    cockpitSessionId,
    history,
    workspaceRoot,
    requestId,
  })
    ? path
    : null;
}

export async function loadSelectedResumeSessionState({
  dispatch,
  rpcSessionId,
  cockpitSessionId,
  session,
  workspace,
  workspaceRoot,
  isCurrent = () => true,
}: {
  dispatch: AppDispatch;
  rpcSessionId: string;
  cockpitSessionId?: number | null;
  session: PiResumeSessionSummary;
  workspace: WorkspaceSummary | null;
  workspaceRoot?: string | null;
  isCurrent?: () => boolean;
}): Promise<void> {
  const requestId = beginSessionHistoryRead(dispatch, rpcSessionId, session.path);
  const history = await piRpcLoadSessionActivity(session.path);
  if (!isCurrent() || !sessionHistoryReadIsCurrent(dispatch, rpcSessionId, requestId)) return;
  if (
    !publishResumedSessionHistory({
      dispatch,
      rpcSessionId,
      cockpitSessionId,
      history,
      workspaceRoot,
      requestId,
    })
  )
    return;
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
