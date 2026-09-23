import type { GitRepoStatus, MultiRepoGitStatus } from "../../../shared/git";
import type { KanbanMetadata, KanbanRepository } from "../../../shared/kanban";

export type TaskGitStateView =
  | { status: "loading"; changedFileCount: 0; repos: [] }
  | { status: "no-task-repos"; changedFileCount: 0; repos: [] }
  | { status: "no-match"; changedFileCount: 0; repos: []; repoLabels: string[] }
  | { status: "clean"; changedFileCount: 0; repos: GitRepoStatus[]; repoLabels: string[] }
  | { status: "dirty"; changedFileCount: number; repos: GitRepoStatus[]; repoLabels: string[] };

function normalize(value: string | null | undefined) {
  return (value ?? "").trim().toLowerCase();
}

function repoNames(repo: KanbanRepository) {
  const fullName = normalize(repo.name);
  const shortName = fullName.split("/").pop() ?? fullName;
  return new Set([fullName, shortName].filter(Boolean));
}

function statusNames(status: GitRepoStatus) {
  return [status.repoName, status.displayName].map(normalize).filter(Boolean);
}

function statusMatchesRepo(status: GitRepoStatus, repo: KanbanRepository) {
  const names = repoNames(repo);
  return statusNames(status).some((name) => names.has(name));
}

function statusMatchesFeature(status: GitRepoStatus, repo: KanbanRepository) {
  const feature = normalize(repo.featureBranch);
  if (!feature) return false;
  return normalize(status.branch) === feature || normalize(status.worktreeName) === feature;
}

function findSafeMatchesForRepo(repo: KanbanRepository, statuses: MultiRepoGitStatus) {
  const candidates = statuses.filter((status) => statusMatchesRepo(status, repo));
  if (candidates.length === 0) return [];

  const feature = normalize(repo.featureBranch);
  if (feature) {
    return candidates.filter((status) => statusMatchesFeature(status, repo));
  }

  return candidates.length === 1 ? candidates : [];
}

function uniqueStatuses(statuses: GitRepoStatus[]) {
  const seen = new Set<string>();
  return statuses.filter((status) => {
    const key = status.repoRoot;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function buildTaskGitStateView(
  metadata: KanbanMetadata | null | undefined,
  allReposGitStatus: MultiRepoGitStatus | null | undefined,
  isLoading: boolean,
): TaskGitStateView {
  if (isLoading || allReposGitStatus === null || allReposGitStatus === undefined) {
    return { status: "loading", changedFileCount: 0, repos: [] };
  }

  const repositories = metadata?.repositories ?? [];
  if (repositories.length === 0) {
    return { status: "no-task-repos", changedFileCount: 0, repos: [] };
  }

  const repoLabels = repositories.map((repo) => repo.name);
  const matchedRepos = uniqueStatuses(
    repositories.flatMap((repo) => findSafeMatchesForRepo(repo, allReposGitStatus)),
  );

  if (matchedRepos.length === 0) {
    return { status: "no-match", changedFileCount: 0, repos: [], repoLabels };
  }

  const changedFileCount = matchedRepos.reduce((total, repo) => total + repo.files.length, 0);
  return changedFileCount > 0
    ? { status: "dirty", changedFileCount, repos: matchedRepos, repoLabels }
    : { status: "clean", changedFileCount: 0, repos: matchedRepos, repoLabels };
}
