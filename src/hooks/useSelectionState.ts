import { useReducer, useCallback } from "react";

// ---------------------------------------------------------------------------
// useSelectionState — single useReducer for the selection trio that was
// previously 3 separate useState calls in App.tsx.
//
// selectedEpicId / selectedTaskPath / browsedTaskPath are always updated
// together or with cross-dependencies. A reducer makes the state transitions
// atomic and explicit while keeping backward-compatible setter APIs.
// ---------------------------------------------------------------------------

export type SelectionState = {
  epicId: string | null;
  taskPath: string | null;
  browsedPath: string | null;
};

type SelectionAction =
  | { type: "set-epic-id"; epicId: React.SetStateAction<string | null> }
  | { type: "set-task-path"; taskPath: React.SetStateAction<string | null> }
  | { type: "set-browsed-path"; browsedPath: React.SetStateAction<string | null> };

function resolveSetState<T>(action: React.SetStateAction<T>, current: T): T {
  return typeof action === "function" ? (action as (prev: T) => T)(current) : action;
}

function selectionReducer(state: SelectionState, action: SelectionAction): SelectionState {
  switch (action.type) {
    case "set-epic-id":
      return { ...state, epicId: resolveSetState(action.epicId, state.epicId) };
    case "set-task-path":
      return { ...state, taskPath: resolveSetState(action.taskPath, state.taskPath) };
    case "set-browsed-path":
      return { ...state, browsedPath: resolveSetState(action.browsedPath, state.browsedPath) };
  }
}

export function useSelectionState() {
  const [selection, dispatch] = useReducer(selectionReducer, {
    epicId: null,
    taskPath: null,
    browsedPath: null,
  });

  const setSelectedEpicId = useCallback(
    (epicId: React.SetStateAction<string | null>) => dispatch({ type: "set-epic-id", epicId }),
    [],
  );

  const setSelectedTaskPath = useCallback(
    (taskPath: React.SetStateAction<string | null>) => dispatch({ type: "set-task-path", taskPath }),
    [],
  );

  const setBrowsedTaskPath = useCallback(
    (browsedPath: React.SetStateAction<string | null>) =>
      dispatch({ type: "set-browsed-path", browsedPath }),
    [],
  );

  return {
    selectedEpicId: selection.epicId,
    selectedTaskPath: selection.taskPath,
    browsedTaskPath: selection.browsedPath,
    setSelectedEpicId,
    setSelectedTaskPath,
    setBrowsedTaskPath,
  };
}
