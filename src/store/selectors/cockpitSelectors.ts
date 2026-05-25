import { createSelector } from "@reduxjs/toolkit";
import type { RootState } from "../store";
import type { CockpitDiffSelection } from "../../types";
import { selectTurns } from "./harnessSelectors";
import { selectCockpitDiffSelection } from "./sessionsSelectors";
import { getTurnFiles, getVisibleTurns } from "../../lib/cockpit";

export const selectCockpitTaskPath = createSelector(
  [(s: RootState) => s.harness.liveCockpitSessionId, (s: RootState) => s.sessions.byId],
  (liveSid, byId) => (liveSid !== null ? (byId[liveSid]?.taskPath ?? null) : null),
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

// ---------------------------------------------------------------------------
// Cockpit diff auto-select policy (T065)
// ---------------------------------------------------------------------------

const selectVisibleTurnsForLiveSession = createSelector([selectTurns], (turns) =>
  getVisibleTurns(turns),
);

/**
 * Pure derivation of the desired cockpit diff selection given current state:
 * - No turns → null
 * - Current selection still valid → keep current
 * - Current selection invalid/absent → newest edited file
 */
export const selectDesiredCockpitDiff = createSelector(
  [selectVisibleTurnsForLiveSession, selectCockpitDiffSelection],
  (turns, currentSelection): CockpitDiffSelection | null => {
    if (turns.length === 0) return null;
    if (currentSelection) {
      const sel = turns.find((t) => t.turnId === currentSelection.turnId);
      if (sel && sel.files[currentSelection.path]) return currentSelection;
    }
    const newestTurn = turns[0];
    const newestFile = newestTurn ? getTurnFiles(newestTurn)[0] : null;
    return newestTurn && newestFile ? { turnId: newestTurn.turnId, path: newestFile.path } : null;
  },
);
