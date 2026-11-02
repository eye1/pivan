import type { GitRepoStatus, MultiRepoGitStatus } from "../../../shared/git";
import type { KanbanMetadata, KanbanPullRequest, KanbanRepository } from "../../../shared/kanban";

import type { GitStatusInventory } from "../../git/domain/gitInventory";

type KanbanBranchPrRecord = {
  repoLabel: string;
  baseBranch: string;
  featureBranch: string;
  pullRequests: Array<{
    label: string;
    href: string | null;
    numberLabel: string;
    correlationLabel: string;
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

function repositoryRecord(repo: KanbanRepository): KanbanBranchPrRecord {
  return {
    repoLabel: repo.name,
    baseBranch: repo.baseBranch ?? "—",
    featureBranch: repo.featureBranch ?? "—",
    pullRequests: repo.pullRequests.map((pr, index) => ({
      label: pullRequestLabel(pr),
      href: pr.url,
      numberLabel: pr.number ? `#${pr.number}` : "—",
      correlationLabel: pr.number ? `#${pr.number}` : `PR ${index + 1}`,
      stateLabel: pr.state ?? "Not recorded",
      ciLabel: pr.ci ?? "Not recorded",
      taskLinkLabel: pr.taskLink ?? "—",
    })),
  };
}

function repoMatches(status: GitRepoStatus, repo: KanbanRepository) {
  // Discovery supplies local identity, not a verified remote owner. Never strip an
  // owner qualifier or use a worktree display label to override repository facts.
  const identity = comparable(status.repoName ?? status.displayName);
  return Boolean(identity) && identity === comparable(repo.name);
}

function matchTaskRoot(
  repositories: KanbanRepository[],
  statuses: MultiRepoGitStatus,
): { status: GitRepoStatus | null; label: string } {
  if (!repositories.length || repositories.some((repo) => !normalize(repo.name))) {
    return { status: null, label: "Repository metadata unavailable" };
  }
  if (repositories.length !== 1) {
    return { status: null, label: "Multiple repositories — no single task-wide working tree" };
  }
  const repo = repositories[0];
  const candidates = statuses.filter(
    (status) =>
      repoMatches(status, repo) && (!repo.featureBranch || status.branch === repo.featureBranch),
  );
  if (candidates.length > 1)
    return { status: null, label: "Ambiguous Git roots — status unconfirmed" };
  if (!candidates.length) {
    return {
      status: null,
      label: repo.name.includes("/")
        ? "Repository identity unconfirmed"
        : repo.featureBranch
          ? "Task worktree unavailable"
          : "Repository context unavailable",
    };
  }
  return { status: candidates[0], label: "" };
}

function formatAheadBehind(status: GitRepoStatus | null) {
  if (!status) return null;
  if (!status.upstream) return "No upstream configured";
  if (status.aheadBy === null || status.behindBy === null) return "Upstream comparison unavailable";
  const parts: string[] = [];
  if (status.aheadBy && status.aheadBy > 0) parts.push(`ahead ${status.aheadBy}`);
  if (status.behindBy && status.behindBy > 0) parts.push(`behind ${status.behindBy}`);
  return parts.length > 0 ? parts.join(" · ") : "up to date with upstream";
}

function confidenceLabel(
  metadata: Pick<KanbanMetadata, "repositories"> | null,
  status: GitRepoStatus | null,
) {
  const repositories = metadata?.repositories ?? [];
  const matchingRepo = status ? repositories.find((repo) => repoMatches(status, repo)) : null;
  const feature = matchingRepo?.featureBranch ?? null;
  if (!status) {
    return "Live branch state unconfirmed; recorded repository, branch and PR facts are retained.";
  }
  if (feature && status.branch === feature) {
    return `Matched recorded feature branch in ${status.rootKindLabel}.`;
  }
  if (feature) {
    return `Matched repo ${status.displayName}, but current branch differs from recorded feature branch ${feature}.`;
  }
  return `Repository context only: ${status.displayName}; no task feature branch recorded or confirmed.`;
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
  metadata: Pick<KanbanMetadata, "repositories"> | null,
  allReposGitStatus: MultiRepoGitStatus | null | undefined,
  scan: Pick<GitStatusInventory, "phase" | "error"> & { retainObserved?: boolean } = {
    phase: allReposGitStatus == null ? "unknown" : "ready",
    error: null,
  },
): KanbanBranchPrSnapshot {
  const repositories = metadata?.repositories ?? [];
  const repositoryRecords = repositories.map(repositoryRecord);
  const pullRequests = repositories.flatMap((repo) =>
    repo.pullRequests.map((pr) => ({ repo: repo.name, pr })),
  );
  const match = matchTaskRoot(repositories, allReposGitStatus ?? []);
  const retained = Boolean(scan.retainObserved && allReposGitStatus != null);
  const status = scan.phase === "ready" || retained ? match.status : null;
  const uncertainty =
    scan.phase === "loading"
      ? "Checking Git status…"
      : scan.phase === "failed"
        ? "Git status unavailable — scan failed"
        : scan.phase === "unknown"
          ? "Git status not yet scanned"
          : match.label;
  const dirtyFileCount = status?.files.length ?? null;
  const failedObservation = scan.phase === "failed" && retained;
  const dirtyTone =
    status && !failedObservation ? (status.files.length ? "dirty" : "clean") : "unknown";
  const observedStateLabel = status
    ? status.files.length
      ? `${status.files.length} dirty ${status.files.length === 1 ? "file" : "files"}`
      : "Working tree clean"
    : uncertainty;
  const dirtyStateLabel =
    failedObservation && status
      ? `Last known: ${observedStateLabel.toLowerCase()}`
      : observedStateLabel;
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
      ? (singlePr.state ?? "—")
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
    targetConfidenceLabel:
      scan.phase === "failed"
        ? `${scan.error ?? "Scan failed"}. Live branch state unconfirmed; no availability inference made.`
        : confidenceLabel(metadata, status),
    approvalBoundaryLabel:
      "Read-only: push, merge, deploy, and bypass actions require explicit operator approval.",
  };
}
