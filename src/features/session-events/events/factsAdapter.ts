import {
  compactionEnded,
  compactionStarted,
  messageFinalized,
  questionReceived,
  sessionConnected,
  sessionDisconnected,
  sessionError,
  sessionDiagnostic,
  textReceived,
  thinkingEnded,
  thinkingReceived,
  statusReceived,
  toolCallUpdate,
  toolOutputUpdated,
  toolUseEnded,
  toolUseStarted,
  turnIdle,
  turnAborted,
  inputDispositionReceived,
  queueUpdated,
  queueCleared,
  queueClearFailed,
  queuedInputRejected,
  turnRunning,
  responsePhaseChanged,
  responseMeasurementReceived,
  sessionActivityIdentityChanged,
  clearActivity,
  sessionPathUpdated,
} from "../../session-interaction/state/piRpcSlice";
import {
  agentBusy,
  agentIdle,
  fileEditing,
  harnessSessionEnded,
} from "../../../store/slices/harnessSlice";
import { sessionRemoved as cockpitSessionRemoved } from "../../../store/slices/sessionsSlice";
import { diffRecordsClearedForSession } from "../../../store/slices/diffRecordsSlice";
import type { AppDispatch } from "../../../store/store";
import type { SessionFacts } from "../application/index";

export function createSessionFacts(dispatch: AppDispatch): SessionFacts {
  return {
    responseMeasurementReceived: (payload) => {
      dispatch(responseMeasurementReceived(payload));
    },
    compactionEnded: (payload) => {
      dispatch(compactionEnded(payload));
    },
    compactionStarted: (payload) => {
      dispatch(compactionStarted(payload));
    },
    messageFinalized: (payload) => {
      dispatch(messageFinalized(payload));
    },
    questionReceived: (payload) => {
      dispatch(questionReceived(payload));
    },
    sessionConnected: (payload) => {
      dispatch(sessionConnected(payload));
    },
    sessionDisconnected: (payload) => {
      dispatch(sessionDisconnected(payload));
    },
    sessionError: (payload) => {
      dispatch(sessionError(payload));
    },
    sessionDiagnostic: (payload) => {
      dispatch(sessionDiagnostic(payload));
    },
    textReceived: (payload) => {
      dispatch(textReceived(payload));
    },
    thinkingEnded: (payload) => {
      dispatch(thinkingEnded(payload));
    },
    thinkingReceived: (payload) => {
      dispatch(thinkingReceived(payload));
    },
    statusReceived: (payload) => {
      dispatch(statusReceived(payload));
    },
    toolCallUpdate: (payload) => {
      dispatch(toolCallUpdate(payload));
    },
    toolOutputUpdated: (payload) => {
      dispatch(toolOutputUpdated(payload));
    },
    toolUseEnded: (payload) => {
      dispatch(toolUseEnded(payload));
    },
    toolUseStarted: (payload) => {
      dispatch(toolUseStarted(payload));
    },
    responsePhaseChanged: (payload) => {
      dispatch(responsePhaseChanged(payload));
    },
    inputDispositionReceived: (payload) => {
      dispatch(inputDispositionReceived(payload));
    },
    queueUpdated: (payload) => {
      dispatch(queueUpdated(payload));
    },
    queueCleared: (payload) => {
      dispatch(queueCleared(payload));
    },
    queueClearFailed: (payload) => {
      dispatch(queueClearFailed(payload));
    },
    queuedInputRejected: (payload) => {
      dispatch(queuedInputRejected(payload));
    },
    turnIdle: (payload, aborted) => {
      dispatch(aborted === true ? turnAborted(payload) : turnIdle(payload));
    },
    turnRunning: (payload) => {
      dispatch(turnRunning(payload));
    },
    agentBusy: (payload) => {
      dispatch(agentBusy(payload));
    },
    agentIdle: (payload) => {
      dispatch(agentIdle(payload));
    },
    fileEditing: (payload) => {
      dispatch(fileEditing(payload));
    },
    harnessSessionEnded: (payload) => {
      dispatch(harnessSessionEnded(payload));
    },
    cockpitSessionRemoved: (payload) => {
      dispatch(cockpitSessionRemoved(payload));
    },
    diffRecordsClearedForSession: (payload) => {
      dispatch(diffRecordsClearedForSession(payload));
    },
    clearActivity: (payload) => {
      dispatch(clearActivity({ sessionId: payload, identityChanged: true }));
    },
    sessionIdentityChanged: (payload) => {
      dispatch(sessionActivityIdentityChanged(payload));
    },
    sessionPathUpdated: (payload) => {
      dispatch(sessionPathUpdated(payload));
    },
  };
}
