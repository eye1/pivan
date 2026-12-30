import { parseRecordedChangeSize } from "../../../shared/changeSize";
import type { GitRepoStatus, MultiRepoGitStatus } from "../../../shared/git";
import type {
  KanbanChangeSize,
  KanbanCiTime,
  KanbanMetadata,
  KanbanPullRequest,
  KanbanRepository,
} from "../../../shared/kanban";

import type { GitStatusInventory } from "../../git/domain/gitInventory";
import { parsePrCiTime } from "./prCiTime";
import { recordedOpenPullRequest } from "./prDeliveryFeedback";

type KanbanObservedState = {
  stateLabel: string;
  rootLabel: string | null;
  syncLabel: string | null;
  noteLabel: string | null;
  tone: "clean" | "dirty" | "unknown";
};

type KanbanBranchPrRecord = {
  key: string;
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
    openRequestKey: string | null;
    changeSize: KanbanChangeSize | null;
    ciTime?: KanbanCiTime;
  }>;
};

export type KanbanBranchPrSnapshot = {
  repositoryRecords: KanbanBranchPrRecord[];
};

function normalize(value: string | null | undefined) {
  return (value ?? "").trim();
}

function comparable(value: string | null | undefined) {
  return normalize(value).toLowerCase();
}

export function prCiToneClass(label: string): string {
  switch (comparable(label).replace(/[_-]/g, " ")) {
    case "failure":
    case "failed":
    case "error":
    case "cancelled":
    case "canceled":
    case "timed out":
    case "action required":
    case "startup failure":
      return "kanban-pr-ci kanban-pr-ci--danger";
    case "pending":
    case "queued":
    case "in progress":
    case "waiting":
    case "requested":
    case "running":
      return "kanban-pr-ci kanban-pr-ci--warning";
    default:
      return "kanban-pr-ci";
  }
}

function pullRequestLabel(pr: KanbanPullRequest) {
  return pr.url ?? (pr.number ? `#${pr.number}` : "PR recorded");
}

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
      openRequestKey: recordedOpenPullRequest(repo.name, pr, index)?.key ?? null,
      changeSize: parseRecordedChangeSize(pr.changeSize) ?? null,
      ...(pr.ciTime ? { ciTime: parsePrCiTime(pr.ciTime) } : {}),
    })),
  };
}

function repoMatches(status: GitRepoStatus, repo: KanbanRepository) {
  const identity = comparable(status.repoName ?? status.displayName);
  return Boolean(identity) && identity === comparable(repo.name);
}

type ObservationScan = {
  available: boolean;
  failedObservation: boolean;
  uncertainty: string;
};

function observeAllocation(
  repo: KanbanRepository,
  statuses: MultiRepoGitStatus,
  { available, failedObservation, uncertainty }: ObservationScan,
): KanbanObservedState {
  const match = available ? matchAllocationRoot(repo, statuses) : null;
  const status = match?.status ?? null;
  const observed = status ? observedStateLabel(status) : null;
  return {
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
  };
}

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
      observeAllocation(repo, statuses, scan),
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

function fileCountLabel(count: number) {
  return `${count} dirty ${count === 1 ? "file" : "files"}`;
}

function observedStateLabel(status: GitRepoStatus) {
  return status.files.length ? fileCountLabel(status.files.length) : "Working tree clean";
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

export function buildKanbanBranchPrSnapshot(
  metadata: Pick<KanbanMetadata, "repositories"> | null,
  allReposGitStatus: MultiRepoGitStatus | null | undefined,
  scan: Pick<GitStatusInventory, "phase"> & { retainObserved?: boolean } = {
    phase: allReposGitStatus == null ? "unknown" : "ready",
  },
): KanbanBranchPrSnapshot {
  const retained = Boolean(scan.retainObserved && allReposGitStatus != null);
  const uncertainty =
    scan.phase === "loading"
      ? "Checking Git status…"
      : scan.phase === "failed"
        ? "Git status unavailable — scan failed"
        : "Git status not yet scanned";
  return {
    repositoryRecords: allocationRecords(metadata?.repositories ?? [], allReposGitStatus ?? [], {
      available: scan.phase === "ready" || retained,
      failedObservation: scan.phase === "failed" && retained,
      uncertainty,
    }),
  };
}
