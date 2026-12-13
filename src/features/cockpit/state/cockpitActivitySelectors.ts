import type { RootState } from "../../../store/store";
import { selectLivePiRpcSessionId } from "../../../store/selectors/harnessSelectors";
import {
  selectPiResponseMeasurementForSession,
  selectPiRpcActivityLogForSession,
  selectPiSessionStatusSnapshotForSession,
  selectPiSessionTimingForSession,
} from "../../session-interaction/state/piRpcSelectors";

export function selectCockpitActivity(state: RootState) {
  const livePiRpcSessionId = selectLivePiRpcSessionId(state);
  const session = livePiRpcSessionId ? state.piRpc.sessions[livePiRpcSessionId] : undefined;
  return {
    livePiRpcSessionId,
    inspectionSessionPath: session?.activeSessionPath ?? null,
    inspectionActivityGeneration: session?.activityGeneration ?? 0,
    activityAvailable: Boolean(session),
    piRpcActivityLog: selectPiRpcActivityLogForSession(state, livePiRpcSessionId),
    activityRange: livePiRpcSessionId ? session?.activityRange : null,
    piSessionStatusSnapshot: selectPiSessionStatusSnapshotForSession(state, livePiRpcSessionId),
    timing: selectPiSessionTimingForSession(state, livePiRpcSessionId),
    timingIdentity: JSON.stringify([
      livePiRpcSessionId,
      session?.activeSessionPath,
      session?.connectionGeneration,
      session?.activityIdentityGeneration,
    ]),
    timingBoundary: JSON.stringify([
      session?.isConnected,
      session?.isRunning,
      session?.error,
      Object.entries(session?.liveResponse?.tools ?? {})
        .filter(([, status]) => status === "completed")
        .map(([id]) => id)
        .sort(),
    ]),
    responseMeasurement: selectPiResponseMeasurementForSession(state, livePiRpcSessionId),
    isLivePiRpcRunning: session?.isRunning ?? false,
  };
}
