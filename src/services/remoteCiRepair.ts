import { invoke } from "@tauri-apps/api/core";
import type { PiSessionOverrides } from "../lib/piSessionOverrides";

export type RemoteCiRepairAction = "create-only" | "create-and-start";
import type { ProtectedRepairRun } from "../shared/monitoring";
export type { ProtectedRepairRun } from "../shared/monitoring";
type RemoteCiRunFailure = {
  kind: "no-jobs";
  status: "completed";
  conclusion: "failure" | "timed_out" | "action_required";
  runUrl: string;
  cause: null;
};
export type RemoteCiRepairInspection = {
  runId: number;
  attempt: number;
  headSha: string;
  scope: "protected-run-v2";
  selection: string;
  runFailure?: RemoteCiRunFailure;
  failures: Array<{
    jobId: number;
    name: string;
    jobUrl: string;
    conclusion: "failure" | "timed_out" | "action_required";
  }>;
  epics: Array<{ path: string; label: string }>;
  availableEpics: Array<{ path: string; label: string }>;
  destinationDiagnostics: Array<{
    epicPath: string;
    label: string;
    kind: "setup-required" | "unavailable";
    message: string;
  }>;
};
export type RemoteCiRepairResult = {
  key: string;
  taskPath: string | null;
  taskId: string | null;
  publication: { state: "published" | "pending" | "uncertain"; failure?: string | null };
  start: {
    state: "authorized" | "not-requested" | "refused" | "uncertain" | "confirmed";
    message?: string;
  };
  replayed: boolean;
  nextAction: string;
};
export type RemoteCiRepairHandler = (
  epicPath: string,
  selection: string,
  action: RemoteCiRepairAction,
  isCurrent?: () => boolean,
  sessionOverrides?: PiSessionOverrides,
) => Promise<RemoteCiRepairResult>;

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
