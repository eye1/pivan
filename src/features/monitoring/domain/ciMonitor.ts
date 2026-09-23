import type { MonitorTask, MonitorWorkspace } from "./workspaceInput";
import type { TrackedPrTask } from "../../../shared/monitoring";

function normalized(value: string | null | undefined) {
  const item = (value ?? "").trim();
  if (!item || item.toLowerCase() === "pending" || item === "—" || item.toLowerCase() === "none") {
    return "";
  }
  return item;
}

function repoPathForName(workspace: MonitorWorkspace, repoValue: string | null | undefined) {
  const repoName = normalized(repoValue);
  if (!repoName) return null;
  const repo = workspace.repos.find(
    (candidate) => candidate.name === repoName && candidate.isGitRepo,
  );
  return repo?.path ?? null;
}

function isTerminalDone(task: MonitorTask) {
  const status = (task.statusText ?? "").toLowerCase();
  return status.includes("done") || status.includes("cancelled");
}

export function collectTrackedPrTasks(workspace: MonitorWorkspace | null): TrackedPrTask[] {
  if (!workspace) return [];
  return workspace.epics.flatMap((epic) =>
    epic.tasks.flatMap((task) => {
      if (isTerminalDone(task)) return [];
      return (task.kanban?.repositories ?? []).flatMap((repo) =>
        repo.pullRequests.flatMap((pr) => {
          const prRef = normalized(pr.url) || (pr.number ? String(pr.number) : "");
          return prRef
            ? [{ taskPath: task.path, prRef, repoPath: repoPathForName(workspace, repo.name) }]
            : [];
        }),
      );
    }),
  );
}
