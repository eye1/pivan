import type { KanbanRepository } from "../../shared/kanban";
import type { GitRepoStatus } from "../../shared/git";
import type { SourceCheckout } from "../../services/sourceBrowser";

export const resourceRepo = (
  name = "app",
  branch: string | null = "task/feature",
): KanbanRepository => ({
  name,
  featureBranch: branch,
  baseBranch: "main",
  deployTarget: null,
  pullRequests: [],
});
export const resourceCheckout = (
  repository = "app",
  kind: "primary" | "worktree" = "worktree",
  name = "task worktree",
): SourceCheckout => ({
  repository,
  kind,
  name,
  path: `/configured ${kind}/${repository}/${name}`,
});
export const resourceGit = (
  checkout: SourceCheckout,
  overrides: Partial<GitRepoStatus> = {},
): GitRepoStatus => ({
  repoRoot: checkout.path,
  repoName: checkout.repository,
  displayName: checkout.name,
  rootKind: "feature-worktree",
  rootKindLabel: "Feature worktree",
  worktreeName: checkout.name,
  branch: "task/feature",
  upstream: null,
  aheadBy: null,
  behindBy: null,
  files: [],
  ...overrides,
});
