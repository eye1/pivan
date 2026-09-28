import type { RemoteCiMonitorSnapshot } from "../../../shared/monitoring";
import type { MonitorWorkspace } from "./workspaceInput";

export const ACTIVE_REMOTE_CI_MONITOR_INTERVAL_MS = 60 * 1000;

export function remoteCiActiveRequestKey(workspace: MonitorWorkspace | null | undefined): string {
  if (!workspace) return "";

  // This is a workspace cadence key, not provider evidence or recovery consent.
  // Restarting on observed status/retirement cancels the native delivery that
  // produced those facts. Read changed requests on the existing cadence instead.
  const hasWork = workspace.epics.some((epic) =>
    epic.tasks.some((task) => {
      const metadata = task.kanban;
      if (metadata?.remoteCi?.activeRequests.length) return true;
      const scheduler = metadata?.scheduler;
      return Boolean(
        task.statusText?.includes("In progress") &&
        metadata?.remoteCi?.runHistory?.length &&
        scheduler?.runId &&
        (scheduler.runState === "running" ||
          (scheduler.runState === "failed" && metadata?.substate === "CI failed")),
      );
    }),
  );
  return hasWork ? "active" : "";
}

export function createRemoteCiIdleSnapshot(
  workspaceRoot: string,
  checkedAt: string,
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
