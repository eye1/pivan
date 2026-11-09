import type { RemoteCiMonitorSnapshot } from "../../../shared/monitoring";
import type { MonitorWorkspace } from "./workspaceInput";

export const ACTIVE_REMOTE_CI_MONITOR_INTERVAL_MS = 180 * 1000;

export function remoteCiWorkspaceKey(workspace: MonitorWorkspace | null | undefined): string {
  return workspace?.root ?? "";
}

export function createRemoteCiIdleSnapshot(
  workspaceRoot: string,
  checkedAt: string,
): RemoteCiMonitorSnapshot {
  return {
    checkedAt,
    workspaceRoot,
    state: "unknown",
    summary: "No protected-branch CI observation yet.",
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
