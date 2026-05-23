import { createSelector } from "@reduxjs/toolkit";
import { classifyGitSyncPath } from "../../lib/gitSync";
import type { RootState } from "../store";

export const selectAllReposGitStatus = (s: RootState) => s.git.allReposGitStatus;
export const selectSelectedDiffPath = (s: RootState) => s.git.selectedDiffPath;
export const selectDiffOriginalContent = (s: RootState) => s.git.diffOriginalContent;
export const selectDiffModifiedContent = (s: RootState) => s.git.diffModifiedContent;
export const selectIsLoadingAllReposGitStatus = (s: RootState) => s.git.isLoadingAllReposGitStatus;
export const selectIsLoadingDiff = (s: RootState) => s.git.isLoadingDiff;
export const selectDiffNotice = (s: RootState) => s.git.diffNotice;
const selectPendingGitSyncPaths = (s: RootState) => s.git.pendingGitSyncPaths;
const selectAutoCommitEnabled = (s: RootState) => s.uiPrefs.autoCommitEnabled;
const selectWorkspaceRoot = (s: RootState) => s.workspace.summary?.root ?? null;

export const selectEligiblePendingGitSyncPaths = createSelector(
  [selectPendingGitSyncPaths, selectAutoCommitEnabled, selectWorkspaceRoot],
  (paths, autoCommitEnabled, workspaceRoot) =>
    paths.filter((path) => {
      const classification = classifyGitSyncPath(path, workspaceRoot);
      if (classification.className === "ignored") return false;
      if (autoCommitEnabled) return true;
      return classification.className === "harness";
    }),
);

export const selectReposWithChanges = createSelector(
  [selectAllReposGitStatus],
  (statuses) => statuses ?? [],
);
