import { invoke, listen } from "./nativeTransport";

export const readDuty = () => invoke<boolean>("get_duty");

export const saveDuty = (enabled: boolean) => invoke<boolean>("set_duty", { enabled });

export const takeDutyLaunches = (workspaceRoot: string) =>
  invoke<string[]>("duty_take_launches", { workspaceRoot });

export const reportDutyLaunchFailed = (workspaceRoot: string, epicId: string) =>
  invoke<void>("duty_launch_failed", { workspaceRoot, epicId });

export const listenDutyChanged = (refresh: () => void) =>
  listen<void>("pivan:duty-changed", () => refresh());

export const listenDutyLaunchRequested = (drain: () => void) =>
  listen<void>("pivan:duty-launch-requested", () => drain());
