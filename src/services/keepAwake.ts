import { invoke, listen, type UnlistenFn } from "./nativeTransport";

export interface KeepAwakeStatus {
  enabled: boolean;
  holding: boolean;
  lid?: "covered" | "onBattery" | "failed";
  error?: string;
}

export function readKeepAwakeStatus(): Promise<KeepAwakeStatus> {
  return invoke<KeepAwakeStatus>("get_keep_awake_status");
}

export function setKeepAwakeEnabled(enabled: boolean): Promise<void> {
  return invoke<void>("set_keep_awake_enabled", { enabled });
}

export function listenKeepAwakeStatus(changed: () => void): Promise<UnlistenFn> {
  return listen("keep-awake:status-changed", changed);
}
