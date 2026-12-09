import { isDoneTask } from "../../../parsers/status-helpers";
import type { KanbanPullRequest } from "../../../shared/kanban";
import type { TaskSummary, WorkspaceSummary } from "../../../types";
import { closedWithinBadgeWindow } from "./taskTerminalTimestamp";

export type PullRequestStateCheck =
  | { status: "pending" }
  | { status: "checked"; state: string; checkedAt: string }
  | { status: "failed"; error: string };

export type PullRequestStateChecks = Partial<Record<string, PullRequestStateCheck>>;

type RecordedOpenPullRequest = {
  key: string;
  identity: string;
  url: string | null;
  number: string | null;
};

export function recordedOpenPullRequest(repoName: string, pr: KanbanPullRequest, index: number) {
  if (pr.state?.toLowerCase() !== "open") return null;
  const url = pr.url?.trim() || null;
  const number = pr.number?.toString() ?? url?.match(/\/pull\/(\d+)$/)?.[1] ?? null;
  return {
    key: JSON.stringify([repoName, number ?? url ?? index]),
    identity: number ? `${repoName} #${number}` : (url ?? `${repoName} PR ${index + 1}`),
    number,
    url,
  } satisfies RecordedOpenPullRequest;
}

export function shouldCheckRecordedPullRequests(task: TaskSummary, nowMs = Date.now()) {
  return isDoneTask(task) && closedWithinBadgeWindow(task, nowMs);
}

function candidates(task: TaskSummary, nowMs: number) {
  if (!shouldCheckRecordedPullRequests(task, nowMs)) return [];
  return (task.kanban?.repositories ?? []).flatMap((repo) =>
    repo.pullRequests.flatMap((pr, index) => {
      const recorded = recordedOpenPullRequest(repo.name, pr, index);
      return recorded ? [{ ...recorded, repoName: repo.name }] : [];
    }),
  );
}

type PullRequestStateRequest = { key: string; prRef: string; repoPath: string | null };

export function collectPullRequestStateRequests(workspace: WorkspaceSummary, nowMs: number) {
  const requests = new Map<string, PullRequestStateRequest>();
  for (const { tasks } of workspace.epics) {
    for (const task of tasks) {
      for (const pr of candidates(task, nowMs)) {
        const prRef = pr.url ?? pr.number;
        if (!prRef || (requests.has(pr.key) && !pr.url)) continue;
        const repoPath =
          workspace.repos.find((repo) => repo.name === pr.repoName && repo.isGitRepo)?.path ?? null;
        requests.set(pr.key, { key: pr.key, prRef, repoPath });
      }
    }
  }
  return [...requests.values()];
}

export function pullRequestProviderState(check: PullRequestStateCheck | undefined) {
  if (check?.status !== "checked") return null;
  switch (check.state) {
    case "OPEN":
      return "open";
    case "MERGED":
      return "merged";
    case "CLOSED":
      return "closed";
    default:
      return null;
  }
}

export function closedTaskPullRequestBadge(
  task: TaskSummary,
  checks: PullRequestStateChecks,
  nowMs = Date.now(),
) {
  const recorded = new Map(candidates(task, nowMs).map((pr) => [pr.key, pr]));
  let confirmedOpen = false;
  let unresolved = false;
  const hints = [...recorded.values()].map(({ key, identity }) => {
    const check = checks[key];
    const state = pullRequestProviderState(check);
    if (state === "open") confirmedOpen = true;
    if (state) return `${identity}: ${state} on GitHub`;
    unresolved = true;
    return `${identity}: ${check?.status === "pending" ? "checking GitHub" : "open not confirmed"}`;
  });
  if (!confirmedOpen && !unresolved) return null;
  return { confirmedOpen, hint: hints.sort().join("; ") };
}
