import { createSelector } from "@reduxjs/toolkit";
import type { RootState } from "../store";
import type { CockpitDiffSelection } from "../../types";
import { selectTurns } from "./harnessSelectors";
import { selectCockpitDiffSelection, selectCockpitFollowLatest } from "./sessionsSelectors";
import { getTurnFiles, getVisibleTurns } from "../../lib/cockpit";

const EMPTY_EXPLICIT_SESSION_CONTEXT_BY_ID = {};

export const selectCockpitTaskPath = createSelector(
  [
    (s: RootState) => s.harness.liveCockpitSessionId,
    (s: RootState) =>
      s.harness.piRpcSessionContextByCockpitId ?? EMPTY_EXPLICIT_SESSION_CONTEXT_BY_ID,
    (s: RootState) => s.sessions.byId,
  ],
  (liveSid, explicitContextById, byId) => {
    if (liveSid === null) return null;
    return explicitContextById[liveSid]?.taskPath ?? byId[liveSid]?.taskPath ?? null;
  },
);

export const selectCockpitChecklist = createSelector(
  [(s: RootState) => s.harness.liveCockpitSessionId, (s: RootState) => s.sessions.byId],
  (liveSid, byId) => {
    if (liveSid === null) return { path: null, content: "" };
    const session = byId[liveSid];
    return {
      path: session?.cockpitChecklistPath ?? null,
      content: session?.cockpitChecklistContent ?? "",
    };
  },
);

export const selectCockpitTrace = createSelector(
  [(s: RootState) => s.harness.liveCockpitSessionId, (s: RootState) => s.sessions.byId],
  (liveSid, byId) => {
    if (liveSid === null) return { path: null, content: null };
    const session = byId[liveSid];
    return {
      path: session?.cockpitTracePath ?? null,
      content: session?.cockpitTraceContent ?? null,
    };
  },
);

export const selectCockpitPlan = createSelector(
  [(s: RootState) => s.harness.liveCockpitSessionId, (s: RootState) => s.sessions.byId],
  (liveSid, byId) => {
    if (liveSid === null) return { path: null, content: null };
    const session = byId[liveSid];
    return {
      path: session?.cockpitPlanPath ?? null,
      content: session?.cockpitPlanContent ?? null,
    };
  },
);

// ---------------------------------------------------------------------------
// Cockpit diff auto-select policy (T065)
// ---------------------------------------------------------------------------

const selectVisibleTurnsForLiveSession = createSelector([selectTurns], (turns) =>
  getVisibleTurns(turns),
);

/**
 * Pure derivation of the desired cockpit diff selection given current state:
 * - No turns → null
 * - Current selection invalid/absent → newest edited file
 * - Follow-latest enabled → newest edited file
 * - Manual pinned selection → keep current, except follow the same file to its newest turn
 */
export const selectDesiredCockpitDiff = createSelector(
  [selectVisibleTurnsForLiveSession, selectCockpitDiffSelection, selectCockpitFollowLatest],
  (turns, currentSelection, followLatest): CockpitDiffSelection | null => {
    if (turns.length === 0) return null;

    const newestTurn = turns[0];
    const newestFile = newestTurn ? getTurnFiles(newestTurn)[0] : null;
    const newestSelection =
      newestTurn && newestFile ? { turnId: newestTurn.turnId, path: newestFile.path } : null;
    if (!newestSelection) return null;

    if (!currentSelection) return newestSelection;

    const selectedTurn = turns.find((t) => t.turnId === currentSelection.turnId);
    const currentStillValid = Boolean(selectedTurn?.files[currentSelection.path]);
    if (!currentStillValid) return newestSelection;

    if (followLatest) return newestSelection;

    if (newestSelection.path === currentSelection.path) return newestSelection;

    return currentSelection;
  },
);
