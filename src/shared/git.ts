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
export interface GitSyncDiagnostic {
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
