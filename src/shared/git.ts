import type { GitPreview } from "../types/gitPreview";

export type GitComparisonEntry = {
  path: string;
  oldPath: string | null;
  status: string;
  scope: "branch" | "staged" | "unstaged" | "untracked";
};
export type GitComparison = {
  root: string;
  branch: string;
  head: string;
  target: {
    repository: string;
    reference: string;
    source: string;
    confirmed: boolean;
    sha: string;
    mergeBase: string;
  } | null;
  metadataPaths: string[];
  branchError: string | null;
  branchEntries: GitComparisonEntry[];
  localEntries: GitComparisonEntry[];
  branchLimited: boolean;
  localLimited: boolean;
  observedAt: number;
};
export type GitComparisonContent = {
  preview?: GitPreview | null;
  original: string | null;
  modified: string | null;
  notice: string | null;
};
export type GitComparisonSelection = { root: string; entry: GitComparisonEntry };
export function comparisonSelectionKey(selection: GitComparisonSelection): string {
  const { root, entry } = selection;
  return JSON.stringify([root, entry.path, entry.oldPath, entry.scope]);
}
export type GitComparisonInvalidation = Record<string, string[] | null> | null;
export type GitComparisonContext = {
  taskPath: string;
  active: boolean;
  review: {
    visibleCount: number;
    collapsedRoots: string[];
    viewport: { listTop: number; viewerTop: number; viewerLeft: number };
  };
  invalidationRevision: number;
  dirtyRoots: GitComparisonInvalidation;
  refreshTarget: boolean;
  rootErrors: Record<string, string>;
  contentError: string | null;
  contentObservation: GitComparison | null;
  selected: GitComparisonSelection | null;
  selectionRevision: number;
  observations: (GitComparison & { retainedBranchObservedAt?: number })[];
  revision: number;
  error: string | null;
  requestId: string | null;
  targetRequestId?: string | null;
  contentRequestId: string | null;
  contentKey: string | null;
  content: GitComparisonContent | null;
};

export type GitChangedFile = {
  path: string;
  repoRelativePath: string;
  status: string;
};
type GitRootKind = "harness-control" | "canonical-clone" | "feature-worktree" | "external-local";
export type GitRepoStatus = {
  repoRoot: string;
  displayName: string;
  rootKind: GitRootKind;
  rootKindLabel: string;
  repoName: string | null;
  worktreeName: string | null;
  branch: string | null;
  upstream: string | null;
  aheadBy: number | null;
  behindBy: number | null;
  files: GitChangedFile[];
};
export type MultiRepoGitStatus = GitRepoStatus[];
export interface GitOperationReference {
  store: string;
  operationId: string;
}
export interface GitIndexLockObservation {
  observationId: string;
  startedAt: number;
  observedAt: number;
  checkout: string | null;
  indexPath: string | null;
  lockPath: string | null;
  presence: "present" | "absent" | "unknown";
  physical: {
    device: number;
    inode: number;
    mode: number;
    changedNs: number;
    modifiedNs: number;
  } | null;
  confidence: "candidate" | "unknown";
  holderReason: string;
  reason: string | null;
  operations: (GitOperationReference & { relation: "candidate" | "historical-failure" })[];
  lookupReason: string | null;
}
export interface GitSyncDiagnostic {
  kind?: "index-lock";
  indexPath?: string;
  operationReferences?: GitOperationReference[];
  source: "pi-start" | "pi-turn-done" | "harness-cleanup";
  severity: "info" | "warning" | "error";
  message: string;
  detail?: string;
  retryable: boolean;
  updatedAt: number;
}
export type HarnessDivergenceIndicatorView =
  | { visible: false }
  | {
      visible: true;
      status:
        | "ahead"
        | "behind"
        | "split"
        | "diagnostic-info"
        | "diagnostic-warning"
        | "diagnostic-error";
      label: string;
      tooltip: string;
      ariaLabel: string;
      persistenceKey: string | null;
    };
