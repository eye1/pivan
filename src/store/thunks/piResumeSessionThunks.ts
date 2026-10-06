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
  const history = await piRpcLoadSessionActivity(session.path);
  if (!isCurrent()) return;
  dispatch(
    activityLoaded({
      sessionId: rpcSessionId,
      entries: history.entries,
      sessionPath: history.sessionPath,
    }),
  );

  if (cockpitSessionId === null || cockpitSessionId === undefined) return;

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
