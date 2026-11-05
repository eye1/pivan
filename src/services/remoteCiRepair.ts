import { invoke } from "@tauri-apps/api/core";

export type RemoteCiRepairAction = "create-only" | "create-and-start";
type RemoteCiRepairFailure = {
  jobId: number;
  name: string;
  jobUrl: string;
  conclusion: "failure" | "timed_out" | "action_required";
};
export type RemoteCiRepairInspection = {
  runId: number;
  attempt: number;
  headSha: string;
  scope: "run-v1";
  selection: string; // One bounded complete run snapshot, never a selected job.
  failures: RemoteCiRepairFailure[];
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
  task: import("../types").TaskSummary,
  request: import("../shared/kanban").KanbanRemoteCiRequest,
  selection: string,
  action: RemoteCiRepairAction,
) => Promise<RemoteCiRepairResult>;

export function inspectRemoteCiRepair(taskPath: string, requestId: string) {
  return invoke<RemoteCiRepairInspection>("remote_ci_repair_task", {
    taskPath,
    requestId,
    action: "inspect",
    selection: null,
  });
}

export function createRemoteCiRepair(
  taskPath: string,
  requestId: string,
  selection: string,
  action: RemoteCiRepairAction,
) {
  return invoke<RemoteCiRepairResult>("remote_ci_repair_task", {
    taskPath,
    requestId,
    selection,
    action,
  });
}
