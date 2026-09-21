import { invoke } from "@tauri-apps/api/core";

export type SuccessorOutcome = { status: string; message?: string; taskPath?: string };
export type SuccessorRequest = { id: string; taskPath: string; workspaceRoot: string };
export type SuccessorSnapshot = {
  successor?: string;
  enabled?: boolean;
  statuses?: string[];
  messages?: string[];
};

export function configureTaskSuccessor(predecessor: string, successor: string | null) {
  return invoke<SuccessorOutcome>("task_successor_configure", { predecessor, successor });
}
export function taskSuccessorSnapshot(predecessor: string) {
  return invoke<SuccessorSnapshot>("task_successor_operation", {
    operation: "snapshot",
    id: predecessor,
  });
}
// Serialize expensive canonical probes across mounted details. Obsolete queued work is skipped;
// a started native call retains its existing ten-second deadline and never grants authority.
let readinessQueue: Promise<unknown> = Promise.resolve();
export async function hasReadyTaskSuccessor(paths: string[], cancelled: () => boolean) {
  for (const id of paths) {
    if (cancelled()) return false;
    const probe = readinessQueue.then(() =>
      cancelled()
        ? { ready: false }
        : invoke<{ ready: boolean; reason?: string }>("task_successor_operation", {
            operation: "readiness",
            id,
          }),
    );
    readinessQueue = probe.catch(() => undefined);
    if ((await probe).ready && !cancelled()) return true;
  }
  return false;
}

export function pendingTaskSuccessors() {
  return invoke<SuccessorRequest[]>("task_successor_operation", { operation: "pending" });
}
export function taskSuccessorOperation(
  id: string,
  operation: "claim" | "verify" | "begin" | "finish",
  outcome?: "started" | "skipped" | "uncertain",
) {
  return invoke<SuccessorOutcome>("task_successor_operation", { id, operation, outcome });
}
