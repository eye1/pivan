import { createSelector } from "@reduxjs/toolkit";
import type { RootState } from "../store";

export const selectAllReposGitStatus = (s: RootState) => s.git.allReposGitStatus;
export const selectSelectedDiffPath = (s: RootState) => s.git.selectedDiffPath;
export const selectDiffOriginalContent = (s: RootState) => s.git.diffOriginalContent;
export const selectDiffModifiedContent = (s: RootState) => s.git.diffModifiedContent;
export const selectIsLoadingAllReposGitStatus = (s: RootState) => s.git.isLoadingAllReposGitStatus;
export const selectIsLoadingDiff = (s: RootState) => s.git.isLoadingDiff;
export const selectDiffNotice = (s: RootState) => s.git.diffNotice;

export const selectReposWithChanges = createSelector(
  [selectAllReposGitStatus],
  (statuses) => statuses ?? [],
);
