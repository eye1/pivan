import { createSelector } from "@reduxjs/toolkit";
import {
  selectLiveCockpitSessionId,
  selectLivePiRpcSessionId,
} from "../../../store/selectors/harnessSelectors";
import type { RootState } from "../../../store/store";
import type { CockpitLaunchFacts } from "../domain/cockpitLaunchOrigins";
import { selectCockpitTaskPath } from "./cockpitSelectors";

function selectSourceSession(state: RootState) {
  const id = selectLivePiRpcSessionId(state);
  return id ? state.piRpc.sessions[id] : undefined;
}

export const selectCockpitLaunchFacts = createSelector(
  [
    (state: RootState) => state.workspace.summary?.root ?? null,
    selectLivePiRpcSessionId,
    selectLiveCockpitSessionId,
    selectCockpitTaskPath,
    (state: RootState) => selectSourceSession(state)?.activeSessionPath ?? null,
    (state: RootState) => {
      const id = selectLiveCockpitSessionId(state);
      return id !== null && state.harness.piRpcSessionIds.includes(id);
    },
    (state: RootState) => Boolean(selectSourceSession(state)),
  ],
  (
    workspaceRoot,
    sourceSessionId,
    cockpitId,
    taskPath,
    rawSessionPath,
    registered,
    hasRpcSession,
  ): CockpitLaunchFacts => ({
    workspaceRoot,
    sourceSessionId,
    cockpitId,
    taskPath,
    rawSessionPath,
    registered,
    hasRpcSession,
  }),
);
