import type {
  GitComparisonContext,
  GitComparisonEntry,
  GitRepoStatus,
  MultiRepoGitStatus,
} from "../../../shared/git";
import type { KanbanMetadata, KanbanRepository } from "../../../shared/kanban";

export type TaskGitStateView =
  | { status: "loading"; changedFileCount: 0; repos: [] }
  | { status: "no-task-repos"; changedFileCount: 0; repos: [] }
  | { status: "no-match"; changedFileCount: 0; repos: []; repoLabels: string[] }
  | { status: "clean"; changedFileCount: 0; repos: GitRepoStatus[]; repoLabels: string[] }
  | { status: "dirty"; changedFileCount: number; repos: GitRepoStatus[]; repoLabels: string[] };

/** The category heading and badge count the same paths, not rows or rename endpoints. */
export function comparisonCategoryPaths(entries: GitComparisonEntry[]) {
  return [...new Set(entries.map((entry) => entry.path))];
}

/**
 * Whether the task records at least one repository feature branch. This is Cockpit Git's
 * eligibility: recorded presence only, not proof that a checkout or comparison is ready.
 */
export function taskHasRecordedFeatureBranch(metadata: KanbanMetadata | null | undefined) {
  return (metadata?.repositories ?? []).some((repo) => Boolean(repo.featureBranch?.trim()));
}

/** A compact badge derived only from associated comparison metadata. */
export function taskComparisonBadge(
  metadata: KanbanMetadata | null | undefined,
  roots: { root: string; base: string; feature?: string }[],
  context: GitComparisonContext | undefined,
  inventoryLoading: boolean,
): string | null {
  const repositories = metadata?.repositories ?? [];
  if (!repositories.length) return null;
  if (inventoryLoading) return "Checking";
  if (!roots.length) return "Unavailable";
  if (!context) return "Checking";
  // Identical recorded associations are not extra roots. Conflicting or missing
  // associations remain incomplete rather than becoming an exact zero.
  const expected = new Set(
    repositories.map((repo) =>
      JSON.stringify([normalize(repo.name), repo.baseBranch ?? "", repo.featureBranch ?? ""]),
    ),
  ).size;
  const observations = roots.flatMap(({ root }) => {
    const observation = context.observations.find((item) => item.root === root);
    return observation ? [observation] : [];
  });
  const total = observations.reduce(
    (sum, observation) =>
      sum +
      comparisonCategoryPaths(observation.localEntries).length +
      (observation.target ? comparisonCategoryPaths(observation.branchEntries).length : 0),
    0,
  );
  const pending = Boolean(
    context.requestId ||
    context.targetRequestId ||
    context.revision === 0 ||
    context.refreshTarget ||
    context.dirtyRoots === null ||
    Object.keys(context.dirtyRoots).length,
  );
  const incomplete =
    roots.length < expected ||
    roots.length > 16 ||
    observations.length < roots.length ||
    Boolean(context.error) ||
    Object.keys(context.rootErrors).length > 0 ||
    observations.some((o) => !o.target || o.localLimited || o.branchLimited || o.branchError);
  const lastKnown = observations.some(
    (o) =>
      Boolean(context.rootErrors[o.root] || (o.branchError && o.target)) ||
      Boolean(
        o.target && !o.target.confirmed && o.target.source !== "Recorded base · unpublished branch",
      ),
  );
  if (lastKnown || (pending && observations.some((o) => o.target))) {
    return `${total} · Last-known${incomplete ? " / incomplete" : ""}`;
  }
  if (incomplete || pending) return total ? `${total}+` : pending ? "Checking" : "Unavailable";
  return total ? String(total) : null;
}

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
  const feature = (repo.featureBranch ?? "").trim();
  if (!feature) return false;
  return status.branch === feature || (!status.branch && status.worktreeName === feature);
}

function findSafeMatchesForRepo(repo: KanbanRepository, statuses: MultiRepoGitStatus) {
  const candidates = statuses.filter((status) => statusMatchesRepo(status, repo));
  if (candidates.length === 0) return [];

  const feature = normalize(repo.featureBranch);
  if (feature) {
    const matches = candidates.filter((status) => statusMatchesFeature(status, repo));
    return matches.length === 1 ? matches : [];
  }

  return candidates.length === 1 ? candidates : [];
}

export function taskComparisonRoots(
  metadata: KanbanMetadata | null | undefined,
  statuses: MultiRepoGitStatus | null | undefined,
) {
  return (metadata?.repositories ?? [])
    .flatMap((repo) =>
      findSafeMatchesForRepo(repo, statuses ?? []).map((status) => ({
        root: status.repoRoot,
        base: repo.baseBranch ?? "",
        feature: repo.featureBranch ?? "",
      })),
    )
    .filter(
      (item, index, items) =>
        items.findIndex((candidate) => candidate.root === item.root) === index &&
        items.every(
          (candidate) =>
            candidate.root !== item.root ||
            (candidate.base === item.base && candidate.feature === item.feature),
        ),
    );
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

  // One label per distinct allocation: identical rows are not extra expected roots,
  // while same-name allocations with different feature branches each count.
  const repoLabels = [
    ...new Map(
      repositories.map((repo) => [JSON.stringify([repo.name, repo.featureBranch]), repo.name]),
    ).values(),
  ];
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
