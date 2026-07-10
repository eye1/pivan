import type {
  GitRepoStatus,
  KanbanMetadata,
  KanbanPullRequest,
  KanbanRepository,
  MultiRepoGitStatus,
} from "../types";

type KanbanBranchPrRecord = {
  repoLabel: string;
  baseBranch: string;
  featureBranch: string;
  pullRequests: Array<{
    label: string;
    href: string | null;
    numberLabel: string;
    stateLabel: string;
    ciLabel: string;
    taskLinkLabel: string;
  }>;
};

export type KanbanBranchPrSnapshot = {
  repositoryRecords: KanbanBranchPrRecord[];
  repoLabel: string;
  baseBranch: string;
  featureBranch: string;
  prLabel: string;
  prHref: string | null;
  prNumberLabel: string;
  prStateLabel: string;
  prCiLabel: string;
  prTaskLinkLabel: string;
  dirtyStateLabel: string;
  dirtyTone: "clean" | "dirty" | "unknown";
  dirtyFileCount: number | null;
  matchedRootLabel: string | null;
  matchedRootKindLabel: string | null;
  branchLabel: string | null;
  upstreamLabel: string | null;
  aheadBehindLabel: string | null;
  targetConfidenceLabel: string;
  approvalBoundaryLabel: string;
};

function normalize(value: string | null | undefined) {
  return (value ?? "").trim();
}

function comparable(value: string | null | undefined) {
  return normalize(value).toLowerCase();
}

function pullRequestLabel(pr: KanbanPullRequest) {
  return pr.url ?? (pr.number ? `#${pr.number}` : "PR recorded");
}

function pullRequestState(pr: KanbanPullRequest) {
  const parts = [pr.state, pr.ci ? `CI ${pr.ci}` : null].filter((part): part is string =>
    Boolean(part),
  );
  return parts.length ? `PR recorded · ${parts.join(" · ")}` : "PR recorded";
}

function repositoryRecord(repo: KanbanRepository): KanbanBranchPrRecord {
  return {
    repoLabel: repo.name,
    baseBranch: repo.baseBranch ?? "—",
    featureBranch: repo.featureBranch ?? "—",
    pullRequests: repo.pullRequests.map((pr) => ({
      label: pullRequestLabel(pr),
      href: pr.url,
      numberLabel: pr.number ? `#${pr.number}` : "—",
      stateLabel: pullRequestState(pr),
      ciLabel: pr.ci ?? "—",
      taskLinkLabel: pr.taskLink ?? "—",
    })),
  };
}

function repoMatches(status: GitRepoStatus, repo: KanbanRepository) {
  const repoName = comparable(repo.name).split("/").pop() ?? "";
  return [status.repoName, status.displayName]
    .map(comparable)
    .some((candidate) => candidate === repoName || candidate === comparable(repo.name));
}

function scoreStatus(status: GitRepoStatus, repositories: KanbanRepository[]) {
  const matches = repositories.filter((repo) => repoMatches(status, repo));
  if (!matches.length) return -1;
  let score = 10;
  if (status.rootKind === "feature-worktree") score += 20;
  if (status.rootKind === "canonical-clone") score += 10;
  if (status.rootKind === "harness-control") score += 5;
  const branch = comparable(status.branch);
  const worktreeName = comparable(status.worktreeName);
  const features = matches.map((repo) => comparable(repo.featureBranch)).filter(Boolean);
  if (features.some((feature) => branch === feature || worktreeName === feature)) score += 50;
  else if (features.length && branch) score -= 15;
  return score;
}

function findBestKanbanGitStatus(
  metadata: KanbanMetadata | null,
  allReposGitStatus: MultiRepoGitStatus | null | undefined,
) {
  const repositories = metadata?.repositories ?? [];
  let best: { status: GitRepoStatus; score: number } | null = null;
  for (const status of allReposGitStatus ?? []) {
    const score = scoreStatus(status, repositories);
    if (score < 0) continue;
    if (!best || score > best.score) best = { status, score };
  }
  return best?.status ?? null;
}

function formatAheadBehind(status: GitRepoStatus | null) {
  if (!status) return null;
  const parts: string[] = [];
  if (status.aheadBy && status.aheadBy > 0) parts.push(`ahead ${status.aheadBy}`);
  if (status.behindBy && status.behindBy > 0) parts.push(`behind ${status.behindBy}`);
  return parts.length > 0 ? parts.join(" · ") : "up to date with upstream";
}

function confidenceLabel(metadata: KanbanMetadata | null, status: GitRepoStatus | null) {
  const repositories = metadata?.repositories ?? [];
  const repoLabel = repositories.map((repo) => repo.name).join("; ") || "—";
  const matchingRepo = status ? repositories.find((repo) => repoMatches(status, repo)) : null;
  const feature = matchingRepo?.featureBranch ?? null;
  if (!status) {
    return feature
      ? `No git root matched ${repoLabel}/${feature}; branch state is manual or clean but unconfirmed.`
      : `No git root matched ${repoLabel}; branch state is manual or clean but unconfirmed.`;
  }
  if (feature && (status.branch === feature || status.worktreeName === feature)) {
    return `Matched recorded feature branch in ${status.rootKindLabel}.`;
  }
  if (feature) {
    return `Matched repo ${status.displayName}, but current branch differs from recorded feature branch ${feature}.`;
  }
  return `Matched repo ${status.displayName}; no feature branch recorded in kanban.json.`;
}

function labeledValues(
  repositories: KanbanRepository[],
  getValue: (repo: KanbanRepository) => string | null,
) {
  const values = repositories.flatMap((repo) => {
    const value = getValue(repo);
    return value ? [{ repo: repo.name, value }] : [];
  });
  if (values.length === 1) return values[0].value;
  return values.map(({ repo, value }) => `${repo}: ${value}`).join("; ");
}

export function buildKanbanBranchPrSnapshot(
  metadata: KanbanMetadata | null,
  allReposGitStatus: MultiRepoGitStatus | null | undefined,
): KanbanBranchPrSnapshot {
  const repositories = metadata?.repositories ?? [];
  const repositoryRecords = repositories.map(repositoryRecord);
  const pullRequests = repositories.flatMap((repo) =>
    repo.pullRequests.map((pr) => ({ repo: repo.name, pr })),
  );
  const status = findBestKanbanGitStatus(metadata, allReposGitStatus);
  const dirtyFileCount = status?.files.length ?? null;
  const dirtyTone = status ? (status.files.length ? "dirty" : "clean") : "unknown";
  const dirtyStateLabel = status
    ? status.files.length
      ? `${status.files.length} dirty ${status.files.length === 1 ? "file" : "files"}`
      : "Working tree clean"
    : "No git root matched in current scan";
  const singlePr = pullRequests.length === 1 ? pullRequests[0].pr : null;

  return {
    repositoryRecords,
    repoLabel: repositories.map((repo) => repo.name).join("; ") || "—",
    baseBranch: labeledValues(repositories, (repo) => repo.baseBranch) || "—",
    featureBranch: labeledValues(repositories, (repo) => repo.featureBranch) || "—",
    prLabel: singlePr
      ? pullRequestLabel(singlePr)
      : pullRequests.length
        ? `${pullRequests.length} PRs across ${new Set(pullRequests.map(({ repo }) => repo)).size} repos`
        : "—",
    prHref: singlePr?.url ?? null,
    prNumberLabel:
      labeledValues(repositories, (repo) => {
        const values = repo.pullRequests.flatMap((pr) => (pr.number ? [`#${pr.number}`] : []));
        return values.join(", ") || null;
      }) || "—",
    prStateLabel: singlePr
      ? pullRequestState(singlePr)
      : pullRequests.length
        ? `${pullRequests.length} PRs recorded`
        : "No PR recorded",
    prCiLabel:
      labeledValues(repositories, (repo) => {
        const values = repo.pullRequests.flatMap((pr) => (pr.ci ? [pr.ci] : []));
        return values.join(", ") || null;
      }) || "—",
    prTaskLinkLabel:
      labeledValues(repositories, (repo) => {
        const values = repo.pullRequests.flatMap((pr) => (pr.taskLink ? [pr.taskLink] : []));
        return values.join(", ") || null;
      }) || "—",
    dirtyStateLabel,
    dirtyTone,
    dirtyFileCount,
    matchedRootLabel: status?.displayName ?? null,
    matchedRootKindLabel: status?.rootKindLabel ?? null,
    branchLabel: status?.branch ?? null,
    upstreamLabel: status?.upstream ?? null,
    aheadBehindLabel: formatAheadBehind(status),
    targetConfidenceLabel: confidenceLabel(metadata, status),
    approvalBoundaryLabel:
      "Read-only: push, merge, deploy, and bypass actions require explicit operator approval.",
  };
}
