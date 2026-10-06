import type { PiResumeSessionSummary } from "../../types/piRpc";
import type { WorkspaceSummary } from "../../types";
import type { AppDispatch } from "../store";
import { piRpcLoadSessionActivity } from "../../services/piRpc";
import { activityLoaded } from "../../features/session-interaction/state/piRpcSlice";
import { sessionActivityLoaded } from "../slices/harnessSlice";
import { sessionCleared } from "../slices/sessionsSlice";
import { diffRecordsUpserted } from "../slices/diffRecordsSlice";
import { deriveResumedCockpitStateFromPiActivity } from "../../lib/cockpitResume";
import { inferTaskForResumedPiSession } from "../../lib/piSessionTaskInference";
import { processTaskActivatedForLivePiRpcSession } from "./harnessThunks";

export async function loadSelectedResumeSessionState({
  dispatch,
  rpcSessionId,
  cockpitSessionId,
  session,
  workspace,
  workspaceRoot,
}: {
  dispatch: AppDispatch;
  rpcSessionId: string;
  cockpitSessionId?: number | null;
  session: PiResumeSessionSummary;
  workspace: WorkspaceSummary | null;
  workspaceRoot?: string | null;
}): Promise<void> {
  const history = await piRpcLoadSessionActivity(session.path);
  dispatch(
    activityLoaded({
      sessionId: rpcSessionId,
      entries: history.entries,
      sessionPath: history.sessionPath,
    }),
  );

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
}
