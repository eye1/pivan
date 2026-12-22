import { formatError } from "../../../lib/format";
import { piRpcLoadSessionActivity, piRpcSendRawAndWaitForResponse } from "../../../services/piRpc";
import { refreshPiRpcSessionSnapshot } from "../../../services/piRpcRefresh";
import type { AppDispatch } from "../../../store/store";
import { loadSelectedResumeSessionState } from "../../../store/thunks/piResumeSessionThunks";
import type { WorkspaceSummary } from "../../../types";
import type { PiResumeSessionSummary } from "../../../types/piRpc";
import {
  restorePiResumePreferences,
  resumeDefaultsForHistory,
} from "../adapters/resumePreferences";
import type { AiSessionDefaults } from "../../../store/slices/uiPrefsSlice";
import {
  sessionError,
  sessionPathUpdated,
  sessionRestorationCompleted,
  sessionRestorationStarted,
} from "./piRpcSlice";
import { flushSessionTiming } from "./piTimingPersistence";

export function createPanelSessionChangeGuard() {
  let generation = 0;
  return {
    invalidate() {
      generation += 1;
    },
    begin(dispatch: AppDispatch, sessionId: string, connection: number | undefined) {
      const token = ++generation;
      return () =>
        token === generation &&
        dispatch(
          (_dispatch, getState) =>
            getState().piRpc.sessions[sessionId]?.connectionGeneration === connection,
        );
    },
  };
}

export function startPanelResume({
  dispatch,
  sessionId,
  cockpitSessionId,
  session,
  workspace,
  aiSessionDefaults,
  isRestoringSession,
  beginChange,
  setActiveSessionPath,
}: {
  dispatch: AppDispatch;
  sessionId: string;
  cockpitSessionId?: number | null;
  session: PiResumeSessionSummary;
  workspace: WorkspaceSummary | null;
  aiSessionDefaults: AiSessionDefaults;
  isRestoringSession: boolean;
  beginChange: () => () => boolean;
  setActiveSessionPath: (path: string) => void;
}): Promise<void> | null {
  if (isRestoringSession) return null;
  const isCurrent = beginChange();
  dispatch(sessionRestorationStarted(sessionId));
  return (async () => {
    await flushSessionTiming(sessionId);
    if (!isCurrent()) return;
    const history = await piRpcLoadSessionActivity(session.path);
    if (!isCurrent()) return;
    await piRpcSendRawAndWaitForResponse(
      sessionId,
      JSON.stringify({
        type: "switch_session",
        sessionPath: session.path,
        id: crypto.randomUUID(),
      }),
      ["resume_session", "switch_session"],
    );
    if (!isCurrent()) return;
    const defaults = resumeDefaultsForHistory(aiSessionDefaults, history, session.path, workspace);
    await restorePiResumePreferences({
      sessionId,
      savedSettings: history.savedSettings,
      defaultModel: defaults.model,
      defaultThinking: defaults.thinking,
      isCurrent,
    });
    if (!isCurrent()) return;
    setActiveSessionPath(session.path);
    dispatch(sessionPathUpdated({ sessionId, sessionPath: session.path }));
    await loadSelectedResumeSessionState({
      dispatch,
      rpcSessionId: sessionId,
      cockpitSessionId,
      session,
      workspace,
      isCurrent,
    });
    if (isCurrent()) {
      dispatch(sessionRestorationCompleted(sessionId));
      refreshPiRpcSessionSnapshot(sessionId);
    }
  })().catch((error: unknown) => {
    if (isCurrent())
      dispatch(sessionError({ sessionId, message: formatError(error, "resume session") }));
  });
}
