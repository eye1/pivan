import { createSelector } from "@reduxjs/toolkit";
import { classifyGitSyncPath } from "../domain/gitSync";
import type { RootState } from "../../../store/store";
import { comparisonSelectionKey } from "../../../shared/git";
import type { WorkspaceGitSyncTarget } from "../../../shared/gitBackground";
import { isNativePiGitSyncEnabled } from "../nativeSync";

export const createComparisonContextSelector = () =>
  createSelector(
    [
      (state: Pick<RootState, "git">, contextId: string) => state.git.comparisonContexts[contextId],
      (state: Pick<RootState, "git">) => state.git.comparisonResults,
      (_state: Pick<RootState, "git">, contextId: string) => contextId,
    ],
    (context, results, contextId) => {
      if (!context || context.content || !context.selected || context.contentKey === "unavailable")
        return context;
      const key = comparisonSelectionKey(context.selected);
      const retained = results.find((item) => item.contextId === contextId && item.key === key);
      return retained
        ? { ...context, content: retained.content, contentObservation: retained.observation }
        : context;
    },
  );

export const selectIsGitSyncRunning = (s: RootState) =>
  s.git.isGitSyncRunning ||
  (s.git.nativeBackground?.workspaceRoot === s.workspace.summary?.root &&
    s.git.nativeBackground?.running === true);

export const selectAllReposGitStatus = (s: RootState) => s.git.allReposGitStatus;
export const selectSelectedDiffPath = (s: RootState) => s.git.selectedDiffPath;
export const selectDiffOriginalContent = (s: RootState) => s.git.diffOriginalContent;
export const selectDiffModifiedContent = (s: RootState) => s.git.diffModifiedContent;
export const selectIsLoadingAllReposGitStatus = (s: RootState) => s.git.isLoadingAllReposGitStatus;
export const selectIsLoadingDiff = (s: RootState) => s.git.isLoadingDiff;
export const selectDiffNotice = (s: RootState) => s.git.diffNotice;
const selectPendingGitSyncPaths = (s: RootState) => s.git.pendingGitSyncPaths;
const selectWorkspaceRoot = (s: RootState) => s.workspace.summary?.root ?? null;
const selectNativeSyncGeneration = (s: RootState) => {
  const snapshot = s.git.nativeBackground;
  return snapshot?.enabled && snapshot.workspaceRoot === selectWorkspaceRoot(s)
    ? snapshot.generation
    : null;
};
const selectNativeSyncTarget = createSelector(
  [selectWorkspaceRoot, selectNativeSyncGeneration],
  (workspaceRoot, generation): WorkspaceGitSyncTarget | null =>
    workspaceRoot && generation !== null ? { workspaceRoot, generation } : null,
);
export const selectWorkspaceGitSyncTarget = (s: RootState) =>
  isNativePiGitSyncEnabled() ? selectNativeSyncTarget(s) : null;

const selectCurrentGitSyncDiagnostic = (s: RootState) => s.git.currentGitSyncDiagnostic;

export const selectEligiblePendingGitSyncPaths = createSelector(
  [selectPendingGitSyncPaths, selectWorkspaceRoot],
  (paths, workspaceRoot) =>
    paths.filter((path) => classifyGitSyncPath(path, workspaceRoot).className === "harness"),
);

import type { HarnessDivergenceIndicatorView } from "../../../shared/git";

function pluralCommit(count: number): string {
  return `${count} commit${count === 1 ? "" : "s"}`;
}

function diagnosticDivergenceSuffix(ahead: number, behind: number, upstream: string, ref: string) {
  if (ahead > 0 && behind > 0)
    return ` Harness checkout is also ${pluralCommit(ahead)} ahead and ${pluralCommit(behind)} behind (${ref}).`;
  if (ahead > 0)
    return ` Harness checkout is also ${pluralCommit(ahead)} ahead of ${upstream} (${ref}).`;
  if (behind > 0)
    return ` Harness checkout is also ${pluralCommit(behind)} behind ${upstream} (${ref}).`;
  return "";
}

export const selectHarnessDivergenceIndicator = createSelector(
  [
    selectAllReposGitStatus,
    selectCurrentGitSyncDiagnostic,
    (s: RootState) => s.git.nativeBackground,
    selectWorkspaceRoot,
  ],
  (statuses, diagnostic, native, workspaceRoot): HarnessDivergenceIndicatorView => {
    const harness = statuses?.find((repo) => repo.rootKind === "harness-control") ?? null;
    const ahead = harness?.aheadBy ?? 0;
    const behind = harness?.behindBy ?? 0;
    const branch = harness?.branch ?? "detached HEAD";
    const upstream = harness?.upstream ?? "origin/main";
    const ref = `${branch} ↔ ${upstream}`;
    if (diagnostic) {
      const divergenceSuffix = diagnosticDivergenceSuffix(ahead, behind, upstream, ref);
      const observation = native?.workspaceRoot === workspaceRoot ? native.lockObservation : null;
      const currentLock =
        diagnostic.kind === "index-lock" &&
        diagnostic.indexPath &&
        observation?.checkout === workspaceRoot &&
        observation.indexPath === diagnostic.indexPath &&
        observation.startedAt >= diagnostic.updatedAt
          ? observation
          : null;
      const lockFacts =
        diagnostic.kind !== "index-lock"
          ? ""
          : currentLock
            ? ` Lock observed ${currentLock.presence} at ${new Date(currentLock.observedAt).toISOString()} (${currentLock.indexPath ?? "index unavailable"}). ${currentLock.presence === "absent" ? "Earlier contention is historical; absence does not mean sync succeeded." : "Holder unknown; candidate operations are not ownership evidence."}`
            : " Current lock and holder unknown; the earlier error is historical.";
      const references = diagnostic.operationReferences ?? [];
      const referenceFacts = references.length
        ? ` Operation references (lookup may be unavailable/expired; not proof of cause): ${references.map((ref) => `${ref.operationId} in ${ref.store}`).join(", ")}.`
        : "";
      const candidateFacts = currentLock?.operations.length
        ? ` Related operations: ${currentLock.operations.map((ref) => `${ref.relation} ${ref.operationId} in ${ref.store}`).join(", ")}.`
        : "";
      const historical = currentLock?.presence === "absent";
      const message =
        diagnostic.kind === "index-lock"
          ? `Git reported index-lock contention at ${new Date(diagnostic.updatedAt).toISOString()}.`
          : diagnostic.message;
      const action = diagnostic.retryable
        ? "Pivan will retry automatically; click to start guided harness sync repair if this persists."
        : "Click to start guided harness sync repair.";
      return {
        visible: true,
        status:
          historical && (ahead > 0 || behind > 0)
            ? ahead > 0 && behind > 0
              ? "split"
              : ahead > 0
                ? "ahead"
                : "behind"
            : `diagnostic-${historical ? "info" : diagnostic.severity}`,
        label: historical
          ? ahead > 0
            ? `Git ↑${ahead}`
            : behind > 0
              ? `Git ↓${behind}`
              : "Git history"
          : diagnostic.severity === "error"
            ? "Git issue"
            : "Git sync",
        tooltip: `${message}${diagnostic.detail ? ` ${diagnostic.detail}` : ""}${lockFacts}${referenceFacts}${candidateFacts} ${action}${divergenceSuffix}`,
        ariaLabel: `Harness git diagnostic: ${message}${lockFacts} ${action}${divergenceSuffix}`,
        persistenceKey: null,
      };
    }

    if (ahead <= 0 && behind <= 0) return { visible: false };

    const persistenceKey = JSON.stringify([workspaceRoot, harness?.repoRoot, branch, upstream]);
    if (ahead > 0 && behind > 0) {
      const action =
        "Pivan is auto-resolving operational harness sync when safe; inspect Git if this persists.";
      return {
        visible: true,
        status: "split",
        persistenceKey,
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
        persistenceKey,
        label: `Git ↑${ahead}`,
        tooltip: `Harness checkout has ${pluralCommit(ahead)} ahead of ${upstream} (${ref}). ${action}`,
        ariaLabel: `Harness git divergence: ${pluralCommit(ahead)} ahead of ${upstream}. ${action}`,
      };
    }

    const action =
      "Pivan should fast-forward when the checkout is safe; inspect sync if this persists.";
    return {
      visible: true,
      status: "behind",
      persistenceKey,
      label: `Git ↓${behind}`,
      tooltip: `Harness checkout is ${pluralCommit(behind)} behind ${upstream} (${ref}). ${action}`,
      ariaLabel: `Harness git divergence: ${pluralCommit(behind)} behind ${upstream}. ${action}`,
    };
  },
);

export function gitRepositoryRevealReason(
  statuses: ReturnType<typeof selectReposWithChanges>,
  repoRoot: string | null,
): string | null {
  if (!repoRoot) return "Worktree root unavailable.";
  const matches = statuses.filter((status) => status.repoRoot === repoRoot);
  if (matches.length > 1) return "Conflicting Git view entries for this checkout.";
  return matches.length === 1 ? null : "No changes for this checkout in Git view.";
}

export const selectReposWithChanges = createSelector(
  [selectAllReposGitStatus],
  (statuses) => statuses ?? [],
);
