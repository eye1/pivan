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
const selectWorkspaceRoot = (s: RootState) => s.workspace.summary?.root ?? null;

export const selectEligiblePendingGitSyncPaths = createSelector(
  [selectPendingGitSyncPaths, selectWorkspaceRoot],
  (paths, workspaceRoot) =>
    paths.filter((path) => classifyGitSyncPath(path, workspaceRoot).className === "harness"),
);

export type HarnessDivergenceIndicatorView =
  | { visible: false }
  | {
      visible: true;
      status: "ahead" | "behind" | "split";
      label: string;
      tooltip: string;
      ariaLabel: string;
    };

function pluralCommit(count: number): string {
  return `${count} commit${count === 1 ? "" : "s"}`;
}

export const selectHarnessDivergenceIndicator = createSelector(
  [selectAllReposGitStatus],
  (statuses): HarnessDivergenceIndicatorView => {
    const harness = statuses?.find((repo) => repo.rootKind === "harness-control") ?? null;
    const ahead = harness?.aheadBy ?? 0;
    const behind = harness?.behindBy ?? 0;
    if (ahead <= 0 && behind <= 0) return { visible: false };

    const branch = harness?.branch ?? "detached HEAD";
    const upstream = harness?.upstream ?? "origin/main";
    const ref = `${branch} ↔ ${upstream}`;

    if (ahead > 0 && behind > 0) {
      const action =
        "RepoHub is auto-resolving operational harness sync when safe; inspect Git if this persists.";
      return {
        visible: true,
        status: "split",
        label: `Git ⇅ ${ahead}/${behind}`,
        tooltip: `Harness checkout has ${pluralCommit(ahead)} ahead and ${pluralCommit(behind)} behind (${ref}). ${action}`,
        ariaLabel: `Harness git divergence: ${pluralCommit(ahead)} ahead and ${pluralCommit(behind)} behind ${upstream}. ${action}`,
      };
    }

    if (ahead > 0) {
      const action =
        "Operational state may still be pushing; inspect local commits if this persists.";
      return {
        visible: true,
        status: "ahead",
        label: `Git ↑${ahead}`,
        tooltip: `Harness checkout has ${pluralCommit(ahead)} ahead of ${upstream} (${ref}). ${action}`,
        ariaLabel: `Harness git divergence: ${pluralCommit(ahead)} ahead of ${upstream}. ${action}`,
      };
    }

    const action =
      "RepoHub should fast-forward when the checkout is safe; inspect sync if this persists.";
    return {
      visible: true,
      status: "behind",
      label: `Git ↓${behind}`,
      tooltip: `Harness checkout is ${pluralCommit(behind)} behind ${upstream} (${ref}). ${action}`,
      ariaLabel: `Harness git divergence: ${pluralCommit(behind)} behind ${upstream}. ${action}`,
    };
  },
);

export const selectReposWithChanges = createSelector(
  [selectAllReposGitStatus],
  (statuses) => statuses ?? [],
);
