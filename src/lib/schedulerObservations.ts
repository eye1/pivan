import {
  createObservationRegistry,
  SCHEDULER_JOBS,
  type JobObserver,
  type JobObservation,
} from "../shared/schedulerObservations";

const registry = createObservationRegistry();
const noop: JobObserver = {
  start: () => null,
  finish: () => {},
  active: () => {},
  dispose: () => {},
};
/** Process-memory diagnostics only; no persisted state and no job execution capability. */
export const readFrontendSchedulerObservations = () => [
  ...registry.snapshot(),
  ...(import.meta.env.DEV && storageFixture ? [storageFixture] : []),
];
export const STORAGE_SMOKE_SCENARIOS = [
  "reuse",
  "partial",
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
      outcome: failure ? "failure" : partial ? "incomplete" : "success",
      storageUsage: {
        sampling: "best-effort-v1",
        stage: partial || failure ? "collecting" : "complete",
        cause: failure ? "resource-bound" : partial ? "entry-budget" : "no-work",
        steps: partial ? 5171 : 0,
        coveredSteps: 0,
        sharedInodes: partial ? 12 : 0,
        unresolvedShared: partial ? 2 : 0,
        refresh: {
          version: 1,
          mode: "maintenance",
          discovered: 4,
          refreshed: partial ? 1 : 0,
          reused: partial ? 2 : 4,
          removed: 0,
          pending: partial || failure ? 1 : 0,
          deferred: 0,
          diagnostics:
            failure || partial
              ? [
                  {
                    rootId: "0:0:abcd",
                    cause: "resource-bound",
                    stage: "walk",
                    resourceLimit: "directories",
                  },
                ]
              : [],
          cacheState: memory ? "memory-only" : "persisted",
          cacheWriteError: memory,
          ...(memory ? { cacheError: "cache-payload-bound" as const } : {}),
        },
      },
    },
  };
}
export const retireSchedulerWorkspace = (root: string) => {
  registry.retireWorkspace(root);
  if (storageFixture?.workspaceRoot === root) storageFixture = null;
};
/** Development-only presentation fixtures, visibly attributed and containing no execution capability. */
export function seedSchedulerSmoke(
  workspaceRoot: string | null,
  storageScenario?: StorageSmokeScenario,
): boolean {
  if (
    !import.meta.env.DEV ||
    (storageScenario !== undefined && !STORAGE_SMOKE_SCENARIOS.includes(storageScenario))
  )
    return false;
  if (storageScenario) seedStorageFixture(workspaceRoot, storageScenario);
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
    return {
      start: () => {
        try {
          return observer.start();
        } catch {
          return null;
        }
      },
      finish: (id, outcome) => {
        try {
          observer.finish(id, outcome);
        } catch {
          /* Diagnostics cannot change job results. */
        }
      },
      active: (value) => {
        try {
          observer.active(value);
        } catch {
          /* Best effort. */
        }
      },
      dispose: () => {
        try {
          observer.dispose();
        } catch {
          /* Best effort. */
        }
      },
    };
  } catch {
    return noop;
  }
}
