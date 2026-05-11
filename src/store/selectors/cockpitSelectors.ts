import { createSelector } from "@reduxjs/toolkit";
import type { RootState } from "../store";
import type { CockpitDiffSelection } from "../../types";
import { selectTurns } from "./harnessSelectors";
import { selectCockpitDiffSelection, selectLiveDiffEnabled } from "./sessionsSelectors";
import { getVisibleTurns, getTurnFiles } from "../../components/CockpitTurnTimeline";

export const selectCockpitTaskPath = createSelector(
  [
    (s: RootState) => s.harness.liveTerminalSessionId,
    (s: RootState) => s.sessions.byId,
  ],
  (liveSid, byId) => (liveSid !== null ? (byId[liveSid]?.taskPath ?? null) : null),
);

export const selectCockpitChecklist = createSelector(
  [
    (s: RootState) => s.harness.liveTerminalSessionId,
    (s: RootState) => s.sessions.byId,
  ],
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
  [
    (s: RootState) => s.harness.liveTerminalSessionId,
    (s: RootState) => s.sessions.byId,
  ],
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

export const selectVisibleTurnsForLiveSession = createSelector(
  [selectTurns],
  (turns) => getVisibleTurns(turns),
);

/**
 * Pure derivation of the desired cockpit diff selection given current state:
 * - No turns → null
 * - Live diff on → newest turn's first file
 * - Live diff off, current selection still valid → keep current
 * - Live diff off, current selection invalid → null
 */
export const selectDesiredCockpitDiff = createSelector(
  [selectVisibleTurnsForLiveSession, selectLiveDiffEnabled, selectCockpitDiffSelection],
  (turns, liveDiffEnabled, currentSelection): CockpitDiffSelection | null => {
    if (turns.length === 0) return null;
    const newest = turns[0];
    const firstFile = getTurnFiles(newest)[0] ?? null;
    if (!firstFile) return currentSelection;

    if (liveDiffEnabled) {
      return { turnId: newest.turnId, path: firstFile.path };
    }

    if (currentSelection) {
      const sel = turns.find((t) => t.turnId === currentSelection.turnId);
      if (sel && sel.files[currentSelection.path]) return currentSelection;
    }
    return null;
  },
);
