import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type {
  RemoteCiMonitorSnapshot,
  StartRemoteCiMonitorSchedulerRequest,
} from "../shared/monitoring";

export type RemoteCiNotificationSession = {
  workspaceRoot: string;
  rpcSessionId: string;
  cockpitSessionId: number;
  taskPath: string;
  history: string;
  label: string | null;
};

export function onRemoteCiNotificationSession(
  callback: (session: RemoteCiNotificationSession) => void,
) {
  return listen<RemoteCiNotificationSession>("remote-ci-notification:session", (event) =>
    callback(event.payload),
  );
}

export function startRemoteCiMonitorScheduler(request: StartRemoteCiMonitorSchedulerRequest) {
  return invoke<void>("start_remote_ci_monitor_scheduler", { request });
}

export function stopRemoteCiMonitorScheduler() {
  return invoke<void>("stop_remote_ci_monitor_scheduler");
}

export function onRemoteCiMonitorSnapshot(callback: (snapshot: RemoteCiMonitorSnapshot) => void) {
  return listen<RemoteCiMonitorSnapshot>("remote-ci-monitor:snapshot", (event) =>
    callback(event.payload),
  );
}
