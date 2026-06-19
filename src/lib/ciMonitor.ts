import type { TaskSummary, WorkspaceSummary } from "../types";

export type TrackedPrTask = {
  taskPath: string;
  prRef: string;
  repoPath: string | null;
};

function normalized(value: string | null | undefined) {
  const item = (value ?? "").trim();
  if (!item || item.toLowerCase() === "pending" || item === "—" || item.toLowerCase() === "none") {
    return "";
  }
  return item;
}

function prRefForTask(task: TaskSummary) {
  const metadata = task.kanban;
  return normalized(metadata?.prUrl) || normalized(metadata?.pr) || normalized(metadata?.prNumber);
}

function repoPathForTask(workspace: WorkspaceSummary, task: TaskSummary) {
  const repoName = normalized(task.kanban?.repos?.[0]);
  if (!repoName) return null;
  const repo = workspace.repos.find(
    (candidate) => candidate.name === repoName && candidate.isGitRepo,
  );
  return repo?.path ?? null;
}

function isTerminalDone(task: TaskSummary) {
  const status = (task.statusText ?? "").toLowerCase();
  return status.includes("done") || status.includes("cancelled");
}

export function collectTrackedPrTasks(workspace: WorkspaceSummary | null): TrackedPrTask[] {
  if (!workspace) return [];
  return workspace.epics.flatMap((epic) =>
    epic.tasks.flatMap((task) => {
      if (isTerminalDone(task)) return [];
      const prRef = prRefForTask(task);
      if (!prRef) return [];
      return [{ taskPath: task.path, prRef, repoPath: repoPathForTask(workspace, task) }];
    }),
  );
}
