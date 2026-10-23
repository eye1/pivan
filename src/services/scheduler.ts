import { invoke } from "@tauri-apps/api/core";
import type { JobObservation } from "../shared/schedulerObservations";

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function attempt(value: unknown, completed: boolean): boolean {
  if (value === null) return true;
  return (
    record(value) &&
    Number.isSafeInteger(value.id) &&
    typeof value.startedAt === "number" &&
    Number.isFinite(value.startedAt) &&
    (value.artifactBackup === undefined ||
      (completed &&
        record(value.artifactBackup) &&
        Number.isSafeInteger(value.artifactBackup.runId) &&
        typeof value.artifactBackup.target === "string" &&
        value.artifactBackup.target.length <= 4096 &&
        (value.artifactBackup.error === null ||
          (typeof value.artifactBackup.error === "string" &&
            value.artifactBackup.error.length <= 2048)))) &&
    (completed
      ? typeof value.finishedAt === "number" &&
        Number.isFinite(value.finishedAt) &&
        ["success", "failure", "cancelled", "unavailable"].includes(String(value.outcome))
      : value.finishedAt === null && value.outcome === null)
  );
}
/** Snapshot only: never queries helpers or starts/reconciles a scheduler. */
export async function getSchedulerObservations(): Promise<JobObservation[]> {
  const result = await invoke<unknown>("get_scheduler_observations");
  if (
    !Array.isArray(result) ||
    result.length > 64 ||
    !result.every(
      (cell: unknown) =>
        record(cell) &&
        typeof cell.jobId === "string" &&
        (cell.workspaceRoot === null || typeof cell.workspaceRoot === "string") &&
        typeof cell.instance === "string" &&
        Number.isSafeInteger(cell.generation) &&
        typeof cell.active === "boolean" &&
        typeof cell.schedule === "string" &&
        attempt(cell.current, false) &&
        attempt(cell.latest, true),
    )
  )
    throw new Error("Native scheduler collection malformed or unavailable");
  return result as JobObservation[];
}
