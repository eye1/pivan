import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { TrackedPrTask } from "../lib/ciMonitor";
import type { CiMonitorSnapshot } from "../types";

export type StartCiMonitorSchedulerRequest = {
  workspaceRoot: string;
  trackedPrTasks: TrackedPrTask[];
  intervalMs?: number;
};

export function startCiMonitorScheduler(request: StartCiMonitorSchedulerRequest) {
  return invoke<void>("start_ci_monitor_scheduler", { request });
}

export function requestCiMonitorRun() {
  return invoke<void>("request_ci_monitor_run");
}

export function stopCiMonitorScheduler() {
  return invoke<void>("stop_ci_monitor_scheduler");
}

export function onCiMonitorSnapshot(callback: (snapshot: CiMonitorSnapshot) => void) {
  return listen<CiMonitorSnapshot>("ci-monitor:snapshot", (event) => callback(event.payload));
}
