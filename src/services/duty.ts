import { invoke, listen } from "./nativeTransport";

export type DutyStartStatus =
  { status: "requested" | "starting" | "no-work" } | { status: "live"; sessionId: string };

export interface DutyLaunch {
  epicId: string;
  select: boolean;
}

export const readDutyEpics = (workspaceRoot: string) =>
  invoke<string[]>("duty_view", { workspaceRoot });

export const setDutySwitch = (workspaceRoot: string, epicId: string, enabled: boolean) =>
  invoke<string[]>("duty_set_switch", { workspaceRoot, epicId, enabled });

export const startDutyNow = (workspaceRoot: string, epicId: string) =>
  invoke<DutyStartStatus>("duty_start_now", { workspaceRoot, epicId });

export const takeDutyLaunches = (workspaceRoot: string) =>
  invoke<DutyLaunch[]>("duty_take_launches", { workspaceRoot });

export const reportDutyLaunchFailed = (workspaceRoot: string, epicId: string) =>
  invoke<void>("duty_launch_failed", { workspaceRoot, epicId });

export const listenDutyChanged = (refresh: () => void) =>
  listen<void>("pivan:duty-changed", () => refresh());

export const listenDutyLaunchRequested = (drain: () => void) =>
  listen<void>("pivan:duty-launch-requested", () => drain());
