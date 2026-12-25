import {
  createObservationRegistry,
  guardJobObserver,
  SCHEDULER_JOBS,
  type JobObserver,
  type JobObservation,
} from "../shared/schedulerObservations";

const registry = createObservationRegistry();
const noop = guardJobObserver();
export const readFrontendSchedulerObservations = () => [
  ...registry.snapshot(),
  ...(import.meta.env.DEV && storageFixture ? [storageFixture] : []),
  ...(import.meta.env.DEV && cleanupFixture ? [cleanupFixture] : []),
];
const STORAGE_SMOKE_SCENARIOS = [
  "reuse",
  "partial",
  "warning",
  "capacity",
  "failure",
  "memory-only",
  "clear",
] as const;
export type StorageSmokeScenario = (typeof STORAGE_SMOKE_SCENARIOS)[number];
let storageFixture: JobObservation | null = null;
function seedStorageFixture(root: string | null, scenario: StorageSmokeScenario) {
  if (scenario === "clear") {
    storageFixture = null;
    return;
  }
  const now = Date.now();
  const failure = scenario === "failure";
  const partial = scenario === "partial";
  const capacity = scenario === "capacity";
  const warned = capacity ? 1 : scenario === "warning" ? 12 : 0;
  const warning = warned > 0;
  const warningCause = capacity ? "shared-identities-full" : "resource-bound";
  const memory = scenario === "memory-only";
  storageFixture = {
    jobId: "storage-usage",
    workspaceRoot: root,
    instance: `[fixture] storage ${scenario} — presentation only`,
    generation: 1,
    active: true,
    schedule: "Synthetic presentation fixture; no job executed",
    current: null,
    latest: {
      id: Number.MAX_SAFE_INTEGER,
      startedAt: now - 1224,
      finishedAt: now,
      outcome: failure ? "failure" : partial || warning ? "incomplete" : "success",
      storageUsage: {
        sampling: "best-effort-v1",
        stage: partial || failure || warning ? "collecting" : "complete",
        cause: failure
          ? "folder-count-bound"
          : partial
            ? "entry-budget"
            : warning
              ? "coverage-pending"
              : "no-work",
        steps: partial ? 5171 : 0,
        coveredSteps: 0,
        sharedInodes: capacity ? 262_144 : partial ? 12 : 0,
        unresolvedShared: partial ? 2 : 0,
        refresh: {
          version: 1,
          mode: "maintenance",
          discovered: capacity ? 459 : warning ? 19 : 4,
          ...(capacity
            ? {
                capacity: {
                  folders: { used: 459, limit: 4_096 },
                  directories: { used: 372_778, limit: 1_048_576 },
                  sharedFiles: { used: 262_144, limit: 262_144 },
                  sharedEntries: { used: 274_938, limit: 524_288 },
                },
              }
            : {}),
          refreshed: partial ? 1 : 0,
          reused: capacity ? 458 : partial ? 2 : 4,
          removed: 0,
          pending: partial ? 1 : 0,
          failed: warned,
          warned,
          ...(warning ? { warningCause } : {}),
          deferred: 0,
          diagnostics: Array.from({ length: Math.min(warned, 8) }, (_, index) => ({
            rootId: `0:0:abcd${index}`,
            cause: warningCause,
            stage: capacity ? "commit" : "walk",
            resourceLimit: capacity ? "accounting" : "directories",
          })),
          cacheState: memory ? "memory-only" : "persisted",
          cacheWriteError: memory,
          ...(memory ? { cacheError: "cache-payload-bound" as const } : {}),
        },
      },
    },
  };
}
export type CleanupSmokeScenario = "failure" | "clear";
let cleanupFixture: JobObservation | null = null;
function seedCleanupFixture(root: string | null, scenario: CleanupSmokeScenario) {
  const now = Date.now();
  cleanupFixture =
    scenario === "clear"
      ? null
      : {
          jobId: "retention",
          workspaceRoot: root,
          instance: "[fixture] cleanup failure — presentation only",
          generation: 1,
          active: true,
          schedule: "Synthetic presentation fixture; no job executed",
          current: null,
          latest: {
            id: Number.MAX_SAFE_INTEGER,
            startedAt: now - 850,
            finishedAt: now,
            outcome: "failure",
            retentionFailure: {
              failedCount: 1,
              items: [{ taskId: "T0091", resource: "scratch", cause: "permission" }],
              systemTempErrors: 0,
            },
          },
        };
}
export const retireSchedulerWorkspace = (root: string) => {
  registry.retireWorkspace(root);
  if (storageFixture?.workspaceRoot === root) storageFixture = null;
  if (cleanupFixture?.workspaceRoot === root) cleanupFixture = null;
};
export function seedSchedulerSmoke(
  workspaceRoot: string | null,
  storageScenario?: StorageSmokeScenario,
  cleanupScenario?: CleanupSmokeScenario,
): boolean {
  if (
    !import.meta.env.DEV ||
    (storageScenario !== undefined && !STORAGE_SMOKE_SCENARIOS.includes(storageScenario)) ||
    (cleanupScenario !== undefined && cleanupScenario !== "failure" && cleanupScenario !== "clear")
  )
    return false;
  if (storageScenario) seedStorageFixture(workspaceRoot, storageScenario);
  if (cleanupScenario) seedCleanupFixture(workspaceRoot, cleanupScenario);
  const success = observeJob("process-cleanup", workspaceRoot, "[fixture] success");
  success.finish(success.start(), "success");
  const failure = observeJob("process-cleanup", workspaceRoot, "[fixture] failure / inactive");
  failure.finish(failure.start(), "failure");
  failure.active(false);
  const activeFailure = observeJob("process-cleanup", workspaceRoot, "[fixture] active failure");
  activeFailure.finish(activeFailure.start(), "failure");
  const running = observeJob("session-liveness", workspaceRoot, "[fixture] running");
  running.finish(running.start(), "failure");
  running.start();
  const quiet = observeJob("session-liveness", workspaceRoot, "[fixture] quiet success");
  quiet.finish(quiet.start(), "success");
  const inactive = observeJob(
    "session-liveness",
    workspaceRoot,
    "[fixture] quiet inactive failure",
  );
  inactive.finish(inactive.start(), "failure");
  inactive.active(false);
  observeJob("session-liveness", workspaceRoot, "[fixture] never run");
  return true;
}

export function observeJob(
  jobId: string,
  workspaceRoot: string | null = null,
  instance = "workspace",
): JobObserver {
  try {
    const observer = registry.observe(
      jobId,
      workspaceRoot,
      instance,
      SCHEDULER_JOBS.find((job) => job.id === jobId)?.schedule ?? "Unavailable",
      Date.now,
    );
    return guardJobObserver(observer);
  } catch {
    return noop;
  }
}
