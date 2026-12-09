import { invoke, listen } from "./nativeTransport";
import type {
  RemoteCiMonitorSnapshot,
  StartRemoteCiMonitorSchedulerRequest,
} from "../shared/monitoring";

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
