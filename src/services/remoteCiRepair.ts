import { invoke } from "./nativeTransport";
import type { PiSessionOverrides } from "../lib/piSessionOverrides";
import type {
  ProtectedRepairRun,
  RemoteCiRepairInspection,
  RemoteCiRepairResult,
} from "../shared/monitoring";

export type {
  ProtectedRepairRun,
  RemoteCiRepairInspection,
  RemoteCiRepairResult,
} from "../shared/monitoring";

export type RemoteCiRepairAction = "create-only" | "create-and-start";
export type RemoteCiRepairHandler = (
  epicPath: string,
  run: ProtectedRepairRun,
  selection: string,
  sessionOverrides?: PiSessionOverrides,
) => Promise<void>;

export function inspectRemoteCiRepair(run: ProtectedRepairRun) {
  return invoke<RemoteCiRepairInspection>("remote_ci_repair_task", {
    runLocator: JSON.stringify(run),
    action: "inspect",
    selection: null,
  });
}

export function createRemoteCiRepair(
  epicPath: string,
  selection: string,
  action: RemoteCiRepairAction,
) {
  return invoke<RemoteCiRepairResult>("remote_ci_repair_task", { epicPath, selection, action });
}
