import { createSelector } from "@reduxjs/toolkit";
import type { RootState } from "../store";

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
