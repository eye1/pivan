import type { GitRepoStatus, MultiRepoGitStatus } from "../../../shared/git";
import type { KanbanMetadata, KanbanPullRequest, KanbanRepository } from "../../../shared/kanban";

import type { GitStatusInventory } from "../../git/domain/gitInventory";

/** One allocation's independently matched Git observation, never borrowed from a sibling. */
type KanbanObservedState = {
  stateLabel: string;
  rootLabel: string | null;
  /** Upstream comparison for an observed root. */
  syncLabel: string | null;
  /** Qualifier when the match is weaker than a recorded feature branch. */
  noteLabel: string | null;
  tone: "clean" | "dirty" | "unknown";
};

type KanbanBranchPrRecord = {
  /** Derived, presentation-only allocation identity; never persisted. */
  key: string;
  allocationKey: string;
  /** Repository name, qualified by feature branch only when the name repeats. */
  allocationLabel: string;
  repoLabel: string;
  baseBranch: string;
  featureBranch: string;
  observation: KanbanObservedState;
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

type KanbanAllocationObservation = KanbanObservedState & {
  allocationKey: string;
  allocationLabel: string;
};

export type KanbanBranchPrSnapshot = {
  repositoryRecords: KanbanBranchPrRecord[];
  /** Present only for several recorded allocations; one per unique allocation. */
  allocationObservations: KanbanAllocationObservation[];
  allocationSummaryLabel: string | null;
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

/** Unambiguous derived identity: serialized literal name and feature branch. */
function allocationKey(repo: Pick<KanbanRepository, "name" | "featureBranch">) {
  return JSON.stringify([repo.name, repo.featureBranch]);
}

function allocationLabeler(repositories: KanbanRepository[]) {
  const branchesByName = new Map<string, Set<string>>();
  for (const repo of repositories) {
    const branches = branchesByName.get(repo.name) ?? new Set<string>();
    branches.add(allocationKey(repo));
    branchesByName.set(repo.name, branches);
  }
  return (repo: KanbanRepository) =>
    (branchesByName.get(repo.name)?.size ?? 0) > 1
      ? `${repo.name} · ${repo.featureBranch ?? "no feature branch"}`
      : repo.name;
}

/** Coalesce only exactly identical records; differing duplicates stay visible. */
function uniqueRecords(repositories: KanbanRepository[]) {
  const seen = new Set<string>();
  return repositories.filter((repo) => {
    const key = JSON.stringify(repo);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function repositoryRecord(
  repo: KanbanRepository,
  allocationLabel: string,
  key: string,
  observation: KanbanObservedState,
): KanbanBranchPrRecord {
  return {
    key,
    allocationKey: allocationKey(repo),
    allocationLabel,
    repoLabel: repo.name,
    baseBranch: repo.baseBranch ?? "—",
    featureBranch: repo.featureBranch ?? "—",
    observation,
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

type ObservationScan = {
  /** Statuses may be read: ready, or retained from an earlier accepted observation. */
  available: boolean;
  /** A retained observation whose latest refresh failed: last known, never current. */
  failedObservation: boolean;
  /** Task-wide reason shown when this allocation has no observation to report. */
  uncertainty: string;
};

/** Match one allocation by literal name and feature branch, never by position. */
function observeAllocation(
  repo: KanbanRepository,
  statuses: MultiRepoGitStatus,
  { available, failedObservation, uncertainty }: ObservationScan,
): { status: GitRepoStatus | null; observation: KanbanObservedState } {
  const match = available ? matchAllocationRoot(repo, statuses) : null;
  const status = match?.status ?? null;
  const observed = status ? observedStateLabel(status) : null;
  return {
    status,
    observation: {
      stateLabel: observed
        ? failedObservation
          ? `Last known: ${observed.toLowerCase()}`
          : observed
        : (match?.label ?? uncertainty),
      rootLabel: status ? `${status.displayName} · ${status.rootKindLabel}` : null,
      syncLabel: formatAheadBehind(status),
      noteLabel:
        status && !repo.featureBranch
          ? `Repository context only: no task feature branch recorded or confirmed.`
          : null,
      tone:
        status && !failedObservation
          ? status.files.length
            ? ("dirty" as const)
            : ("clean" as const)
          : ("unknown" as const),
    },
  };
}

/** Records keyed by allocation; differing duplicate rows get an occurrence suffix. */
function allocationRecords(
  repositories: KanbanRepository[],
  statuses: MultiRepoGitStatus,
  scan: ObservationScan,
) {
  const label = allocationLabeler(repositories);
  const occurrences = new Map<string, number>();
  return uniqueRecords(repositories).map((repo) => {
    const key = allocationKey(repo);
    const occurrence = occurrences.get(key) ?? 0;
    occurrences.set(key, occurrence + 1);
    return repositoryRecord(
      repo,
      label(repo),
      occurrence ? `${key}#${occurrence}` : key,
      observeAllocation(repo, statuses, scan).observation,
    );
  });
}

function matchAllocationRoot(
  repo: KanbanRepository,
  statuses: MultiRepoGitStatus,
): { status: GitRepoStatus | null; label: string } {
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

function matchTaskRoot(
  repositories: KanbanRepository[],
  statuses: MultiRepoGitStatus,
): { status: GitRepoStatus | null; label: string } {
  if (!repositories.length || repositories.some((repo) => !normalize(repo.name))) {
    return { status: null, label: "Repository metadata unavailable" };
  }
  const allocations = new Set(repositories.map(allocationKey)).size;
  if (allocations !== 1) {
    return new Set(repositories.map((repo) => repo.name)).size > 1
      ? { status: null, label: "Multiple repositories — no single task-wide working tree" }
      : { status: null, label: "Multiple allocations — no single task-wide working tree" };
  }
  return matchAllocationRoot(repositories[0], statuses);
}

function fileCountLabel(count: number) {
  return `${count} dirty ${count === 1 ? "file" : "files"}`;
}

function observedStateLabel(status: GitRepoStatus) {
  return status.files.length ? fileCountLabel(status.files.length) : "Working tree clean";
}

function plural(count: number, singular: string, pluralForm: string) {
  return `${count} ${count === 1 ? singular : pluralForm}`;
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
  const label = allocationLabeler(repositories);
  const values = repositories.flatMap((repo) => {
    const value = getValue(repo);
    return value ? [{ repo: label(repo), value }] : [];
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
  const observationScan = {
    available: scan.phase === "ready" || retained,
    failedObservation,
    uncertainty,
  };
  const repositoryRecords = allocationRecords(
    repositories,
    allReposGitStatus ?? [],
    observationScan,
  );
  const singlePr = pullRequests.length === 1 ? pullRequests[0].pr : null;
  const aggregate = summarizeAllocations(repositories, allReposGitStatus ?? [], observationScan);

  return {
    repositoryRecords,
    allocationObservations: aggregate ? aggregate.observations : [],
    allocationSummaryLabel: aggregate ? aggregate.summaryLabel : null,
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
    ...(aggregate
      ? {
          dirtyStateLabel: aggregate.stateLabel,
          dirtyTone: aggregate.tone,
          dirtyFileCount: aggregate.fileCount,
        }
      : { dirtyStateLabel, dirtyTone, dirtyFileCount }),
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

/**
 * Several recorded allocations: report each one independently and only claim a
 * task-wide state from a complete set within one logical repository. Multiple
 * logical repositories keep their existing no-single-working-tree meaning.
 */
function summarizeAllocations(
  repositories: KanbanRepository[],
  statuses: MultiRepoGitStatus,
  scan: ObservationScan,
) {
  const { available, failedObservation, uncertainty } = scan;
  if (!repositories.length || repositories.some((repo) => !normalize(repo.name))) return null;
  const label = allocationLabeler(repositories);
  const allocations = [
    ...new Map(repositories.map((repo) => [allocationKey(repo), repo])).values(),
  ];
  if (allocations.length < 2) return null;
  const repositoryCount = new Set(allocations.map((repo) => repo.name)).size;
  const observations = allocations.map((repo) => {
    const { status, observation } = observeAllocation(repo, statuses, scan);
    return {
      status,
      observation: {
        ...observation,
        allocationKey: allocationKey(repo),
        allocationLabel: label(repo),
      },
    };
  });
  const observedRoots = observations.flatMap(({ status }) => (status ? [status] : []));
  const counts = [
    plural(repositoryCount, "repository", "repositories"),
    allocations.length > repositoryCount
      ? plural(allocations.length, "allocation", "allocations")
      : null,
    available
      ? `${observedRoots.length} of ${allocations.length} ${failedObservation ? "last known" : "observed"}`
      : null,
  ];
  const complete = observedRoots.length === allocations.length && !failedObservation;
  const fileCount = observedRoots.reduce((sum, status) => sum + status.files.length, 0);
  const dirtyRoots = observedRoots.filter((status) => status.files.length).length;
  const sameRepository = repositoryCount === 1;
  return {
    observations: observations.map(({ observation }) => observation),
    summaryLabel: counts.filter(Boolean).join(" · "),
    tone:
      sameRepository && complete
        ? fileCount
          ? ("dirty" as const)
          : ("clean" as const)
        : ("unknown" as const),
    fileCount: sameRepository && complete ? fileCount : null,
    // Several logical repositories keep their existing no-single-tree meaning.
    stateLabel:
      !available || !sameRepository
        ? uncertainty
        : complete
          ? fileCount
            ? `${fileCountLabel(fileCount)} in ${dirtyRoots} of ${allocations.length} worktrees`
            : `All ${allocations.length} worktrees clean`
          : failedObservation
            ? `Last known: ${observedRoots.length} of ${allocations.length} worktrees observed — status unconfirmed`
            : `Status unconfirmed — ${observedRoots.length} of ${allocations.length} worktrees observed`,
  };
}
