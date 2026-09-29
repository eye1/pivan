import { createSelector } from "@reduxjs/toolkit";
import type { RootState } from "../../../store/store";
import { findTaskForPath } from "../model/project-tree";

/**
 * Validating selectors — T056 B2: derive selection validity instead of
 * dispatching imperatives at N call sites.
 *
 * Selectors return null when the stored ID/path references
 * something absent from `workspace.summary`. No cleanup dispatches needed.
 */

export const selectSelectedEpicId = createSelector(
  [(s: RootState) => s.selection.epicId, (s: RootState) => s.workspace.summary],
  (epicId, ws) => (epicId && ws?.epics.some((e) => e.id === epicId) ? epicId : null),
);

export const selectSelectedTaskPath = createSelector(
  [(s: RootState) => s.selection.taskPath, (s: RootState) => s.workspace.summary],
  (path, ws) => {
    if (!path || !ws) return null;
    return findTaskForPath(ws, path) ? path : null;
  },
);

export const selectBrowsedTaskPath = createSelector(
  [(s: RootState) => s.selection.browsedPath, (s: RootState) => s.workspace.summary],
  (path, ws) => {
    if (!path || !ws) return null;
    return findTaskForPath(ws, path) ? path : null;
  },
);

/** Highlighted path in project tree: browsed first, task path fallback. */
export const selectHighlightedTaskPath = createSelector(
  [selectBrowsedTaskPath, selectSelectedTaskPath],
  (browsed, selected) => browsed ?? selected,
);
