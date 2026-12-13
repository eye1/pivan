import type { AppDispatch } from "../../../store/store";
import type { PiRpcEventSetters } from "../../../hooks/usePiRpcEvents";
import { piRpcSendRaw } from "../../../services/piRpc";
import { workspaceErrorSet } from "../../../store/slices/uiPrefsSlice";
import {
  sessionCompactionCountReceived,
  sessionStatusSnapshotUpdated,
  sessionUsageReceived,
  sessionUserMessageCountReceived,
} from "./piRpcSlice";

type StatusEvents = Pick<
  PiRpcEventSetters,
  | "setCurrentModel"
  | "setCurrentThinkingLevel"
  | "setContextPct"
  | "setSessionCost"
  | "setSessionUsage"
  | "setSessionCompactionCount"
  | "setSessionUserMessageCount"
  | "setTurnCount"
>;

export function sessionStatusEvents(dispatch: AppDispatch, sessionId: string): StatusEvents {
  return {
    setCurrentModel: (currentModel, contextWindow) =>
      dispatch(sessionStatusSnapshotUpdated({ sessionId, currentModel, contextWindow })),
    setCurrentThinkingLevel: (currentThinkingLevel) =>
      dispatch(sessionStatusSnapshotUpdated({ sessionId, currentThinkingLevel })),
    setContextPct: (contextPct) =>
      dispatch(sessionStatusSnapshotUpdated({ sessionId, contextPct })),
    setSessionCost: (sessionCost) =>
      dispatch(sessionStatusSnapshotUpdated({ sessionId, sessionCost })),
    setSessionUsage: (sessionUsage, sessionPath) =>
      dispatch(sessionUsageReceived({ sessionId, sessionUsage, sessionPath })),
    setSessionCompactionCount: (sessionCompactionCount, sessionPath) =>
      dispatch(sessionCompactionCountReceived({ sessionId, sessionCompactionCount, sessionPath })),
    setSessionUserMessageCount: (sessionUserMessageCount, sessionPath) =>
      dispatch(
        sessionUserMessageCountReceived({ sessionId, sessionUserMessageCount, sessionPath }),
      ),
    setTurnCount: (turnCount) => dispatch(sessionStatusSnapshotUpdated({ sessionId, turnCount })),
  };
}

export function refreshAfterSessionAuth(
  dispatch: AppDispatch,
  sessionId: string,
  currentModel: string | null,
  message: string | null,
) {
  dispatch(sessionStatusSnapshotUpdated({ sessionId, currentModel }));
  void piRpcSendRaw(sessionId, JSON.stringify({ type: "get_available_models" }));
  void piRpcSendRaw(sessionId, JSON.stringify({ type: "get_state" }));
  dispatch(workspaceErrorSet(message));
}
