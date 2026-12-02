import { createSelector } from "@reduxjs/toolkit";
import { shallowEqual } from "react-redux";
import type { RootState } from "../store";

export const selectLiveCockpitSessionId = (s: RootState) => s.harness.liveCockpitSessionId;

/** Current connections include idle/no-turn Resume; retained tabs/activity alone are not live. */
export const selectActivePiRpcCockpitSessionIds = createSelector(
  [
    (s: RootState) => s.harness.piRpcSessionIds,
    (s: RootState) => s.harness.piRpcSessionIdByCockpitId,
    (s: RootState) => s.piRpc.sessions,
  ],
  (piRpcSessionIds, rpcIds, sessions): number[] =>
    piRpcSessionIds.filter((sessionId) => sessions[rpcIds[sessionId]]?.isConnected === true),
  // Streamed text replaces the sessions map; keep the array reference while the ordered IDs are equal.
  { memoizeOptions: { resultEqualityCheck: shallowEqual } },
);

export const selectLivePiRpcSessionId = (s: RootState): string | null => {
  const sid = s.harness.liveCockpitSessionId;
  if (sid === null) return null;
  return s.harness.piRpcSessionIdByCockpitId?.[sid] ?? null;
};
