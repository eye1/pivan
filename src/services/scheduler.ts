import { invoke } from "@tauri-apps/api/core";
import {
  STORAGE_CACHE_ERRORS,
  STORAGE_RESOURCE_LIMITS,
  type JobObservation,
} from "../shared/schedulerObservations";

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function refreshDetail(value: unknown): boolean {
  return (
    record(value) &&
    value.version === 1 &&
    ["bootstrap", "maintenance"].includes(String(value.mode)) &&
    ["discovered", "refreshed", "reused", "removed", "pending", "deferred"].every(
      (key) =>
        Number.isSafeInteger(value[key]) && Number(value[key]) >= 0 && Number(value[key]) <= 4096,
    ) &&
    Array.isArray(value.diagnostics) &&
    value.diagnostics.length <= 8 &&
    value.diagnostics.every(
      (item: unknown) =>
        record(item) &&
        typeof item.rootId === "string" &&
        /^[a-z0-9:-]{1,32}$/.test(item.rootId) &&
        typeof item.cause === "string" &&
        /^[a-z-]{1,48}$/.test(item.cause) &&
        (item.stage === undefined ||
          ["start", "walk", "commit", "catalog"].includes(String(item.stage))) &&
        (item.resourceLimit === undefined ||
          STORAGE_RESOURCE_LIMITS.some((limit) => limit === item.resourceLimit)),
    ) &&
    typeof value.cacheWriteError === "boolean" &&
    (value.cacheError === undefined ||
      (value.cacheWriteError === true &&
        STORAGE_CACHE_ERRORS.some((cause) => cause === value.cacheError))) &&
    [
      "cold",
      "loaded",
      "persisted",
      "memory-only",
      "unavailable",
      "rejected",
      "cache-unavailable",
      "cache-scope-overlap",
    ].includes(String(value.cacheState))
  );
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
      "no-work",
      "io-error",
      "unsafe-descendant",
      "overlapping-root",
      "device-changed",
      "catalog-error",
      "cache-invalid",
    ].includes(String(value.cause)) &&
    ["steps", "coveredSteps", "sharedInodes", "unresolvedShared"].every(
      (key) => Number.isSafeInteger(value[key]) && Number(value[key]) >= 0,
    ) &&
    (value.refresh === undefined ||
      (value.sampling === "best-effort-v1" && refreshDetail(value.refresh))) &&
    Number(value.steps) <=
      (value.refresh === undefined
        ? 2_000_000
        : record(value.refresh) && value.refresh.mode === "maintenance"
          ? 500_000
          : 10_000_000) &&
    Number(value.coveredSteps) <= 32_000_000 &&
    Number(value.sharedInodes) <= (value.refresh === undefined ? 262_144 : 65_536) &&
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
