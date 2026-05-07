import { useCallback, useState } from "react";
import type { CockpitDiffSelection } from "../types";

// ---------------------------------------------------------------------------
// useCockpitSessionState
//
// Owns per-terminal-session cockpit UI state that was previously scattered
// across App.tsx:
//   - cockpitDiffSelections  — which diff is selected in the cockpit per session
//   - liveDiffEnabledBySession — auto-follow toggle per session
//
// App.tsx wires liveTerminalSessionId into this hook to get the derived values
// for the live session and stable callbacks to update them.
// ---------------------------------------------------------------------------

export function useCockpitSessionState(liveTerminalSessionId: number | null) {
  const [cockpitDiffSelections, setCockpitDiffSelections] = useState<Record<number, CockpitDiffSelection | null>>({});
  const [liveDiffEnabledBySession, setLiveDiffEnabledBySession] = useState<Record<number, boolean>>({});

  /** Derived value for the current live session's diff selection. */
  const cockpitDiffSelection = liveTerminalSessionId !== null
    ? (cockpitDiffSelections[liveTerminalSessionId] ?? null)
    : null;

  /** Derived value for the current live session's auto-follow toggle. */
  const liveDiffEnabled = liveTerminalSessionId !== null
    ? (liveDiffEnabledBySession[liveTerminalSessionId] ?? true)
    : false;

  /** Stable setter — only changes when liveTerminalSessionId changes. */
  const handleSetCockpitDiffSelection = useCallback(
    (selection: CockpitDiffSelection | null) => {
      setCockpitDiffSelections((current) => {
        if (liveTerminalSessionId === null) return current;
        return { ...current, [liveTerminalSessionId]: selection };
      });
    },
    [liveTerminalSessionId],
  );

  /** Toggle auto-follow for the current live session. */
  function toggleLiveDiff() {
    if (liveTerminalSessionId === null) return;
    setLiveDiffEnabledBySession((current) => ({
      ...current,
      [liveTerminalSessionId]: !(current[liveTerminalSessionId] ?? true),
    }));
  }

  /** Remove session state when a terminal session is closed. */
  function cleanupSession(sessionId: number) {
    setCockpitDiffSelections((current) => {
      if (!(sessionId in current)) return current;
      const next = { ...current };
      delete next[sessionId];
      return next;
    });
    setLiveDiffEnabledBySession((current) => {
      if (!(sessionId in current)) return current;
      const next = { ...current };
      delete next[sessionId];
      return next;
    });
  }

  return {
    cockpitDiffSelection,
    liveDiffEnabled,
    handleSetCockpitDiffSelection,
    toggleLiveDiff,
    cleanupSession,
  };
}
