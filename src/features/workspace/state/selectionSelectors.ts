import { createSelector } from "@reduxjs/toolkit";
import type { RootState } from "../../../store/store";
import { findTaskForPath } from "../model/project-tree";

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

export const selectHighlightedTaskPath = createSelector(
  [selectBrowsedTaskPath, selectSelectedTaskPath],
  (browsed, selected) => browsed ?? selected,
);
