import { createSelector } from "@reduxjs/toolkit";
import type { RootState } from "../store";

/**
 * Resolve the git context path: the active project-file tab's path,
 * or the workspace root as a fallback. Used by git status auto-load.
 */
export const selectGitContextPath = (s: RootState): string | null => {
  const activeId = s.tabs.activeTabId;
  const activeTab = activeId ? s.tabs.byId[activeId] : undefined;
  if (activeTab?.kind === "project-file") {
    return activeTab.path;
  }
  return s.workspace.summary?.root ?? null;
};

export const selectGitStatus = (s: RootState) => s.git.gitStatus;
export const selectSelectedDiffPath = (s: RootState) => s.git.selectedDiffPath;
export const selectDiffOriginalContent = (s: RootState) => s.git.diffOriginalContent;
export const selectDiffModifiedContent = (s: RootState) => s.git.diffModifiedContent;
export const selectIsLoadingGitStatus = (s: RootState) => s.git.isLoadingGitStatus;
export const selectIsLoadingDiff = (s: RootState) => s.git.isLoadingDiff;
export const selectDiffNotice = (s: RootState) => s.git.diffNotice;

export const selectGroupedGitFiles = createSelector(
  [selectGitStatus],
  (status) => status?.files ?? [],
);

export const selectCommitButton = createSelector(
  [selectGitStatus, selectIsLoadingGitStatus],
  (status, loading) => ({
    disabled: loading || !status || status.files.length === 0,
    label: loading ? "Checking…" : "Commit & Push",
    busy: loading,
  }),
);
