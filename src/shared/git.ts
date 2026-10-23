/** Native Git status wire records shared by Git and task projections. */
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
/** Instant read-only observation, not Git success, ownership or cleanup authority. */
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
  /** Reported index path; absence cannot reconcile an unbound/alias index. */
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
    };
