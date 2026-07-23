import type { RemoteCiMonitorSnapshot, WorkspaceSummary } from "../types";

export const ACTIVE_REMOTE_CI_MONITOR_INTERVAL_MS = 60 * 1000;

export function remoteCiActiveRequestKey(workspace: WorkspaceSummary | null | undefined): string {
  if (!workspace) return "";

  return workspace.epics
    .flatMap((epic) => epic.tasks)
    .flatMap((task) => task.kanban?.remoteCi?.activeRequests ?? [])
    .map((request) =>
      [
        request.requestId,
        request.taskId,
        request.repository.owner,
        request.repository.name,
        request.workflow.id ?? request.workflow.path ?? request.workflow.name ?? "workflow",
        request.kind,
        request.targetRef,
        request.requiredSha,
        request.state,
      ].join(":"),
    )
    .sort()
    .join("|");
}

export function createRemoteCiIdleSnapshot(
  workspaceRoot: string,
  checkedAt = new Date().toISOString(),
): RemoteCiMonitorSnapshot {
  return {
    checkedAt,
    workspaceRoot,
    state: "passed",
    summary: "Remote CI hygiene idle: no active task-linked remote CI requests.",
    active: 0,
    resolved: 0,
    failed: 0,
    unavailable: 0,
    mergePending: 0,
    changedTasks: 0,
    raw: null,
    error: null,
  };
}
