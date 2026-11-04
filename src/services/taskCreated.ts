import { invoke } from "@tauri-apps/api/core";

/** Native-validated publication fact; never reconstructed from a tool transcript. */
export interface TaskCreatedReceipt {
  schemaVersion: 1;
  type: "task-created";
  eventId: string;
  origin: string;
  workspaceRoot: string;
  taskPath: string;
  taskId: string;
  commit: string;
  sequence: number;
  publishedAt: number;
}

interface PendingTaskPublication {
  requestId: string;
  taskPath: string;
  state: "pending" | "published" | "uncertain";
  owner: string;
  handoff: "refused" | "unknown" | "acknowledged" | "unavailable";
  message: string;
}

export interface TaskCreatedSnapshot {
  capable: boolean;
  origin: string | null;
  acknowledgedSequence: number;
  receipts: TaskCreatedReceipt[];
  pendingPublications?: PendingTaskPublication[];
  diagnostics: string[];
}

export function taskCreatedSnapshot(
  sessionId: string,
  acknowledgment?: { origin?: string; eventId?: string },
  inspectOnly = false,
): Promise<TaskCreatedSnapshot> {
  return invoke<TaskCreatedSnapshot>("pi_rpc_task_created_snapshot", {
    sessionId,
    inspectOnly,
    acknowledgedOrigin: acknowledgment?.origin ?? null,
    acknowledgedEventId: acknowledgment?.eventId ?? null,
  });
}

/** Explicit acceptance tail: never admits pending Git work or ready claims. */
export function acknowledgeTaskCreated(
  sessionId: string,
  origin: string,
  eventId: string,
): Promise<void> {
  return invoke("pi_rpc_task_created_acknowledge", { sessionId, origin, eventId });
}
