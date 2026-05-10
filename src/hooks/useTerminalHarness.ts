import { useCallback } from "react";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import {
  activeSessionChanged,
  liveSessionChanged,
} from "../store/slices/harnessSlice";
import { taskRemembered } from "../store/slices/sessionsSlice";
import {
  selectSessionStatuses,
  selectActiveTerminalSessionId,
  selectLiveTerminalSessionId,
  selectEditingNowPath,
  selectTurns,
} from "../store/selectors/harnessSelectors";
import { selectSessionsById } from "../store/selectors/sessionsSelectors";
import { syncTaskSelectionForTerminalSession } from "../store/thunks/harnessThunks";

// ---------------------------------------------------------------------------
// useTerminalHarness — thin Redux facade.
//
// State lives in harnessSlice + sessionsSlice. Tauri harness-activity events
// are handled by the harnessListener (started at store init), which calls
// planHarnessEvent + dispatches processHarnessEvent thunk for all side effects.
//
// This hook provides selectors + bound dispatchers for the UI surface.
// No setter parameters. No Tauri subscriptions. No JSON.stringify-as-dep.
// ---------------------------------------------------------------------------

export function useTerminalHarness() {
  const dispatch = useAppDispatch();

  const activeTerminalSessionId = useAppSelector(selectActiveTerminalSessionId);
  const liveTerminalSessionId = useAppSelector(selectLiveTerminalSessionId);
  const sessionStatuses = useAppSelector(selectSessionStatuses);
  const editingNowPath = useAppSelector(selectEditingNowPath);
  const turns = useAppSelector(selectTurns);
  const sessionsById = useAppSelector(selectSessionsById);

  const setActiveSessionId = useCallback(
    (sid: number | null) => dispatch(activeSessionChanged(sid)),
    [dispatch],
  );
  const setLiveSessionId = useCallback(
    (sid: number | null) => dispatch(liveSessionChanged(sid)),
    [dispatch],
  );

  const syncSelection = useCallback(
    (sessionId: number | null) => {
      void dispatch(syncTaskSelectionForTerminalSession({ sessionId }));
    },
    [dispatch],
  );

  // setTerminalSessionTaskPaths — batch update session→task mappings.
  // Used by TerminalPanel for session lifecycle (created/closed).
  const setTerminalSessionTaskPaths = useCallback(
    (paths: Record<number, string | null> | ((prev: Record<number, string | null>) => Record<number, string | null>)) => {
      const currentState: Record<number, string | null> = {};
      for (const [sid, s] of Object.entries(sessionsById)) {
        currentState[Number(sid)] = s?.taskPath ?? null;
      }
      const resolved = typeof paths === "function" ? paths(currentState) : paths;
      for (const [sid, tp] of Object.entries(resolved)) {
        dispatch(taskRemembered({ sessionId: Number(sid), taskPath: tp }));
      }
    },
    [dispatch, sessionsById],
  );

  return {
    activeTerminalSessionId,
    setActiveTerminalSessionId: setActiveSessionId,
    liveTerminalSessionId,
    setLiveTerminalSessionId: setLiveSessionId,
    sessionStatuses,
    terminalSessionTaskPaths: sessionsById,
    setTerminalSessionTaskPaths,
    editingNowPath,
    turns,
    syncTaskSelectionForTerminalSession: syncSelection,
  };
}
