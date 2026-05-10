import type { RootState } from "../store";

export const selectSelectedEpicId = (s: RootState) => s.selection.epicId;
export const selectSelectedTaskPath = (s: RootState) => s.selection.taskPath;
export const selectBrowsedTaskPath = (s: RootState) => s.selection.browsedPath;

/** Highlighted path in project tree: browsed first, task path fallback. */
export const selectHighlightedTaskPath = (s: RootState) =>
  s.selection.browsedPath ?? s.selection.taskPath;
