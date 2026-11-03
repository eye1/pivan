import {
  createObservationRegistry,
  SCHEDULER_JOBS,
  type JobObserver,
} from "../shared/schedulerObservations";

const registry = createObservationRegistry();
const noop: JobObserver = {
  start: () => null,
  finish: () => {},
  active: () => {},
  dispose: () => {},
};
/** Process-memory diagnostics only; no persisted state and no job execution capability. */
export const readFrontendSchedulerObservations = () => registry.snapshot();
export const retireSchedulerWorkspace = (root: string) => registry.retireWorkspace(root);
export const markJobInactive = (jobId: string, root: string | null) =>
  registry.inactive(jobId, root);
/** Development-only presentation fixtures, visibly attributed and containing no execution capability. */
export function seedSchedulerSmoke(workspaceRoot: string | null): boolean {
  if (!import.meta.env.DEV) return false;
  const success = observeJob("process-cleanup", workspaceRoot, "[fixture] success");
  success.finish(success.start(), "success");
  const failure = observeJob("network-recovery", workspaceRoot, "[fixture] failure / inactive");
  failure.finish(failure.start(), "failure");
  failure.active(false);
  const activeFailure = observeJob("network-recovery", workspaceRoot, "[fixture] active failure");
  activeFailure.finish(activeFailure.start(), "failure");
  const running = observeJob("session-liveness", workspaceRoot, "[fixture] running");
  running.finish(running.start(), "failure");
  running.start();
  const receipt = observeJob("session-receipts", workspaceRoot, "[fixture] receipt success");
  receipt.finish(receipt.start(), "success");
  const inactive = observeJob(
    "session-receipts",
    workspaceRoot,
    "[fixture] receipt inactive failure",
  );
  inactive.finish(inactive.start(), "failure");
  inactive.active(false);
  observeJob("session-receipts", workspaceRoot, "[fixture] never run");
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
