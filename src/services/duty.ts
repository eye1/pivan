import { invoke, listen } from "./nativeTransport";

export const takeDutyLaunches = (workspaceRoot: string) =>
  invoke<string[]>("duty_take_launches", { workspaceRoot });

export const reportDutyLaunchFailed = (workspaceRoot: string, epicId: string) =>
  invoke<void>("duty_launch_failed", { workspaceRoot, epicId });

export const listenDutyLaunchRequested = (drain: () => void) =>
  listen<void>("pivan:duty-launch-requested", () => drain());
