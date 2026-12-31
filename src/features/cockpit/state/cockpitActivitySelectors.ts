import type { RootState } from "../../../store/store";
import { selectLivePiRpcSessionId } from "../../../store/selectors/harnessSelectors";
import {
  selectPiResponseMeasurementForSession,
  selectPiRpcActivityLogForSession,
  selectPiSessionStatusSnapshotForSession,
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
    piSessionStatusSnapshot: selectPiSessionStatusSnapshotForSession(state, livePiRpcSessionId),
    responseMeasurement: selectPiResponseMeasurementForSession(state, livePiRpcSessionId),
    isLivePiRpcRunning: session?.isRunning ?? false,
  };
}
