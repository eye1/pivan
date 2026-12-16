import type {
  GitComparison,
  GitComparisonContext,
  GitComparisonEntry,
  GitComparisonSelection,
  GitRepoStatus,
  MultiRepoGitStatus,
} from "../../../shared/git";
import type { KanbanMetadata, KanbanRepository } from "../../../shared/kanban";
import { sortChangedEntries } from "./changedFileOrder";

export type TaskGitStateView =
  | { status: "loading"; changedFileCount: 0; repos: [] }
  | { status: "no-task-repos"; changedFileCount: 0; repos: [] }
  | { status: "no-match"; changedFileCount: 0; repos: []; repoLabels: string[] }
  | { status: "clean"; changedFileCount: 0; repos: GitRepoStatus[]; repoLabels: string[] }
  | { status: "dirty"; changedFileCount: number; repos: GitRepoStatus[]; repoLabels: string[] };

export function comparisonCategoryPaths(entries: GitComparisonEntry[]) {
  return [...new Set(entries.map((entry) => entry.path))];
}

export function comparisonRowStatus(entry: GitComparisonEntry) {
  const localLabels = { staged: "Staged", unstaged: "Unstaged", untracked: "New" };
  return entry.scope === "branch"
    ? `${entry.status} · Committed`
    : `${entry.status} · ${localLabels[entry.scope]}`;
}

export function comparisonReadStatus(
  context: GitComparisonContext | undefined,
  view: TaskGitStateView,
) {
  const loading = !context || context.revision === 0 || Boolean(context.requestId);
  const message = context?.observations.length
    ? null
    : view.status === "loading"
      ? "Loading task git state"
      : view.status === "no-task-repos"
        ? "No task repository metadata"
        : view.status === "no-match"
          ? "No matching task git root"
          : null;
  const selectedObservation = context?.observations.find((o) => o.root === context.selected?.root);
  const stale = Boolean(
    context?.selected &&
    (context.rootErrors[context.selected.root] ||
      (context.selected.entry.scope === "branch" && selectedObservation?.branchError)),
  );
  const reviewStatus = context?.contentError
    ? `${context.contentObservation ? "Last successful comparison" : "Comparison unavailable"} · ${context.contentError}`
    : stale
      ? `${context?.contentObservation ? "Last successful comparison" : "Comparison unavailable"} · Refresh Git to retry`
      : "";
  const statusMessage = context?.error
    ? `Last-known / incomplete: ${context.error}`
    : (message ??
      (context?.observations.some((o) => o.branchError) ? "Comparison incomplete" : ""));
  return { loading, message, statusMessage, reviewStatus };
}

export function comparisonGroupRows(
  observation: GitComparison,
  group: "local" | "branch",
  visibleCount: number,
) {
  const entries = sortChangedEntries(
    group === "branch" ? observation.branchEntries : observation.localEntries,
  );
  const names = comparisonCategoryPaths(entries);
  const shown = new Set(names.slice(0, visibleCount));
  return {
    names,
    available: group === "local" || Boolean(observation.target),
    rows: entries.filter((entry) => shown.has(entry.path)),
  };
}

export function defaultComparisonSelection(
  active: boolean,
  context: GitComparisonContext | undefined,
): GitComparisonSelection | null {
  if (!active || !context || context.selected) return null;
  const { collapsedRoots, visibleCount } = context.review;
  for (const observation of context.observations) {
    if (collapsedRoots.includes(observation.root)) continue;
    for (const group of ["local", "branch"] as const) {
      const { available, rows } = comparisonGroupRows(observation, group, visibleCount);
      if (available && rows.length) return { root: observation.root, entry: rows[0] };
    }
  }
  return null;
}

export function missingRootsLabel(view: TaskGitStateView, rootCount: number) {
  if (!("repoLabels" in view)) return null;
  const missing = Math.max(0, view.repoLabels.length - rootCount);
  if (!missing) return null;
  const [one, many] =
    new Set(view.repoLabels).size < view.repoLabels.length
      ? ["allocation", "allocations"]
      : ["repository", "repositories"];
  return `${missing} recorded ${missing === 1 ? `${one} has` : `${many} have`} no unique matching checkout. Counts are incomplete.`;
}

export function taskHasRecordedFeatureBranch(metadata: KanbanMetadata | null | undefined) {
  return (metadata?.repositories ?? []).some((repo) => Boolean(repo.featureBranch?.trim()));
}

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
