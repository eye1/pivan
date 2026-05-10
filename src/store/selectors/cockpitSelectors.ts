import { createSelector } from "@reduxjs/toolkit";
import type { RootState } from "../store";

// ---------------------------------------------------------------------------
// T057 cockpit content selectors — derive cockpit body from the live
// terminal session's per-session data. All content reads go through these
// selectors instead of reading from a tab object's fields.
//
// A14: Harness updates per-session data; user updates UI state.
// The two layers never cross. Cockpit visibility is in uiPrefsSlice;
// cockpit content is derived from sessionsSlice via these selectors.
// ---------------------------------------------------------------------------

/** The task path memorized for the live terminal session, or null. */
export const selectCockpitTaskPath = createSelector(
  [
    (s: RootState) => s.harness.liveTerminalSessionId,
    (s: RootState) => s.sessions.byId,
  ],
  (liveSid, byId) => (liveSid !== null ? (byId[liveSid]?.taskPath ?? null) : null),
);

/** Checklist (path + content) for the live terminal session's task. */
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

/** Trace (path + content) for the live terminal session's task. */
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
