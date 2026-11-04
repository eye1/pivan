import { invoke } from "@tauri-apps/api/core";
import type { JobObservation } from "../shared/schedulerObservations";

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function storageDetail(value: unknown): boolean {
  return (
    record(value) &&
    (value.sampling === undefined || value.sampling === "best-effort-v1") &&
    (value.churnObserved === undefined ||
      (value.sampling === "best-effort-v1" && typeof value.churnObserved === "boolean")) &&
    ["collecting", "verifying", "complete", "invalidated"].includes(String(value.stage)) &&
    [
      "complete",
      "verification-pending",
      "coverage-pending",
      "entry-budget",
      "time-budget",
      "filesystem-changed",
      "proof-changed",
      "unsafe-or-unreadable",
      "resource-bound",
      "depth-bound",
      "numeric-overflow",
      "cancelled",
      "proof-unavailable-or-incomplete",
    ].includes(String(value.cause)) &&
    ["steps", "coveredSteps", "sharedInodes", "unresolvedShared"].every(
      (key) => Number.isSafeInteger(value[key]) && Number(value[key]) >= 0,
    ) &&
    Number(value.steps) <= 2_000_000 &&
    Number(value.coveredSteps) <= 32_000_000 &&
    Number(value.sharedInodes) <= 262_144 &&
    Number(value.unresolvedShared) <= Number(value.sharedInodes)
  );
}
function attempt(value: unknown, completed: boolean, jobId: unknown): boolean {
  if (value === null) return true;
  return (
    record(value) &&
    Number.isSafeInteger(value.id) &&
    typeof value.startedAt === "number" &&
    Number.isFinite(value.startedAt) &&
    (value.storageUsage === undefined ||
      (completed && jobId === "storage-usage" && storageDetail(value.storageUsage))) &&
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
        (["success", "failure", "cancelled", "unavailable"].includes(String(value.outcome)) ||
          (value.outcome === "incomplete" &&
            jobId === "storage-usage" &&
            storageDetail(value.storageUsage)))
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
        attempt(cell.current, false, cell.jobId) &&
        attempt(cell.latest, true, cell.jobId),
    )
  )
    throw new Error("Native scheduler collection malformed or unavailable");
  return result as JobObservation[];
}
