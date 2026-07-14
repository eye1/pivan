import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { TrackedPrTask } from "../lib/ciMonitor";
import type { CiMonitorSnapshot } from "../types";

export type StartCiMonitorSchedulerRequest = {
  workspaceRoot: string;
  trackedPrTasks: TrackedPrTask[];
  intervalMs?: number;
};

export type LocalCiHistoryErrorRequest = {
  workspaceRoot: string;
  monitorStage: "scheduler-start" | "scheduler-request" | "snapshot-listener";
  summary: string;
  error: string;
};

export function startCiMonitorScheduler(request: StartCiMonitorSchedulerRequest) {
  return invoke<void>("start_ci_monitor_scheduler", { request });
}

export function requestCiMonitorRun() {
  return invoke<void>("request_ci_monitor_run");
}

export function recordLocalCiHistoryError(request: LocalCiHistoryErrorRequest) {
  return invoke<void>("record_local_ci_history_error", { request });
}

export function stopCiMonitorScheduler() {
  return invoke<void>("stop_ci_monitor_scheduler");
}

export function onCiMonitorSnapshot(callback: (snapshot: CiMonitorSnapshot) => void) {
  return listen<CiMonitorSnapshot>("ci-monitor:snapshot", (event) => callback(event.payload));
}
