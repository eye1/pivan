type ExecutionOutcome = "success" | "failure" | "cancelled" | "unavailable" | "incomplete";
export const STORAGE_CACHE_ERRORS = [
  "cache-binding",
  "cache-lease-open",
  "cache-writer-busy",
  "cache-generation-bound",
  "cache-payload-bound",
  "cache-allocation-bound",
  "cache-serialization",
  "cache-eviction",
  "cache-directory-bound",
  "cache-temp-open",
  "cache-write",
  "cache-sync",
  "cache-rename",
  "cache-directory-sync",
  "cancelled",
] as const;
export const STORAGE_RESOURCE_LIMITS = [
  "path",
  "streams",
  "directories",
  "shared",
  "steps",
  "allocation",
  "accounting",
] as const;
export const STORAGE_CAPACITY_CAUSES = [
  "directory-identities-full",
  "shared-identities-full",
  "shared-memberships-full",
] as const;
export const STORAGE_CAPACITY_KEYS = [
  "folders",
  "directories",
  "sharedFiles",
  "sharedEntries",
] as const;
export type StorageCapacity = Record<
  (typeof STORAGE_CAPACITY_KEYS)[number],
  { used: number; limit: number }
>;
export interface StorageRefreshFacts {
  version: 1;
  mode: "bootstrap" | "maintenance";
  discovered: number;
  capacity?: StorageCapacity;
  refreshed: number;
  reused: number;
  removed: number;
  pending: number;
  failed: number;
  warned: number;
  warningCause?: string;
  deferred: number;
  diagnostics: {
    rootId: string;
    cause: string;
    stage?: "start" | "walk" | "commit" | "catalog";
    resourceLimit?: (typeof STORAGE_RESOURCE_LIMITS)[number];
  }[];
  cacheState: string;
  cacheWriteError: boolean;
  cacheError?: (typeof STORAGE_CACHE_ERRORS)[number];
}
interface StorageAttempt {
  sampling?: "best-effort-v1";
  churnObserved?: boolean;
  stage: "collecting" | "verifying" | "complete" | "invalidated";
  cause:
    | "complete"
    | "verification-pending"
    | "coverage-pending"
    | "entry-budget"
    | "time-budget"
    | "filesystem-changed"
    | "proof-changed"
    | "unsafe-or-unreadable"
    | "resource-bound"
    | "depth-bound"
    | "numeric-overflow"
    | "cancelled"
    | "proof-unavailable-or-incomplete"
    | "no-work"
    | "io-error"
    | "unsafe-descendant"
    | "overlapping-root"
    | "device-changed"
    | "catalog-error"
    | "folder-count-bound"
    | "task-index-bound"
    | "cache-invalid"
    | (typeof STORAGE_CAPACITY_CAUSES)[number];
  steps: number;
  coveredSteps: number;
  sharedInodes: number;
  unresolvedShared: number;
  refresh?: StorageRefreshFacts;
}
export const RETENTION_RESOURCES = [
  "scratch",
  "worktree",
  "worktree-registration",
  "origin-branch",
] as const;
export interface RetentionFailure {
  failedCount: number;
  items: {
    taskId: string;
    resource: (typeof RETENTION_RESOURCES)[number];
    cause: string;
  }[];
  systemTempErrors: number;
  sweepError?: "timeout" | "helper-error";
}
interface JobAttempt {
  id: number;
  startedAt: number;
  finishedAt: number | null;
  outcome: ExecutionOutcome | null;
  storageUsage?: StorageAttempt;
  retentionFailure?: RetentionFailure;
}
export function storageExecutionLabel(attempt: JobAttempt): string | null {
  const detail = attempt.storageUsage;
  const refresh = detail?.refresh;
  if (
    !detail ||
    detail.sampling !== "best-effort-v1" ||
    !refresh ||
    !["success", "incomplete"].includes(attempt.outcome ?? "") ||
    !["complete", "no-work", "entry-budget", "time-budget", "coverage-pending"].includes(
      detail.cause,
    ) ||
    !["collecting", "complete"].includes(detail.stage)
  )
    return null;
  return refresh.warned > 0 || storageCacheWarning(refresh) ? "Completed with warnings" : "Success";
}

export function storageCacheWarning(refresh: StorageRefreshFacts): boolean {
  return (
    refresh.cacheWriteError ||
    refresh.cacheError !== undefined ||
    !["persisted", "loaded", "cold"].includes(refresh.cacheState)
  );
}

export interface JobObservation {
  jobId: string;
  workspaceRoot: string | null;
  instance: string;
  generation: number;
  active: boolean;
  schedule: string;
  current: JobAttempt | null;
  latest: JobAttempt | null;
}
export interface JobObserver {
  start(): number | null;
  finish(id: number | null, outcome: ExecutionOutcome): void;
  active(value: boolean): void;
  dispose(): void;
}

function observeWithoutAffectingJob<T>(observe: () => T, fallback: T): T {
  try {
    return observe();
  } catch {
    return fallback;
  }
}

export function guardJobObserver(observer?: JobObserver): JobObserver {
  return {
    start: () => observeWithoutAffectingJob(() => observer?.start() ?? null, null),
    finish: (id, outcome) =>
      observeWithoutAffectingJob(() => observer?.finish(id, outcome), undefined),
    active: (value) => observeWithoutAffectingJob(() => observer?.active(value), undefined),
    dispose: () => observeWithoutAffectingJob(() => observer?.dispose(), undefined),
  };
}

export function createObservationRegistry(retiredLimit = 32) {
  let sequence = 0;
  const cells = new Map<string, JobObservation>();
  const prune = () => {
    const retired = [...cells.entries()].filter(([, cell]) => !cell.active);
    for (const [key] of retired.slice(0, Math.max(0, retired.length - retiredLimit)))
      cells.delete(key);
  };
  return {
    snapshot: (): JobObservation[] =>
      [...cells.values()].map((cell) => ({
        ...cell,
        current: cell.current ? { ...cell.current } : null,
        latest: cell.latest ? { ...cell.latest } : null,
      })),
    retireWorkspace(workspaceRoot: string) {
      for (const [key, cell] of cells) {
        if (cell.workspaceRoot === workspaceRoot)
          cells.set(key, { ...cell, generation: ++sequence, active: false, current: null });
      }
      prune();
    },
    inactive(jobId: string, workspaceRoot: string | null) {
      for (const cell of cells.values())
        if (cell.jobId === jobId && cell.workspaceRoot === workspaceRoot) cell.active = false;
      prune();
    },
    observe(
      jobId: string,
      workspaceRoot: string | null,
      instance: string,
      schedule: string,
      now: () => number,
    ): JobObserver {
      const key = JSON.stringify([jobId, workspaceRoot, instance]);
      const prior = cells.get(key);
      const cell: JobObservation = {
        jobId,
        workspaceRoot,
        instance,
        schedule,
        generation: ++sequence,
        active: true,
        current: null,
        latest: prior?.latest ?? null,
      };
      cells.delete(key);
      cells.set(key, cell);
      prune();
      const current = () => cells.get(key) === cell;
      return {
        start() {
          if (!current() || !cell.active || cell.current) return null;
          const id = ++sequence;
          cell.current = { id, startedAt: now(), finishedAt: null, outcome: null };
          return id;
        },
        finish(id, outcome) {
          if (!current() || id === null || cell.current?.id !== id) return;
          cell.latest = { ...cell.current, finishedAt: now(), outcome };
          cell.current = null;
        },
        active(value) {
          if (current()) cell.active = value;
          prune();
        },
        dispose() {
          if (!current()) return;
          if (cell.current)
            cell.latest = { ...cell.current, finishedAt: now(), outcome: "cancelled" };
          cell.current = null;
          cell.active = false;
          prune();
        },
      };
    },
  };
}

export const SCHEDULER_JOBS = [
  {
    id: "local-check",
    label: "Workspace state validation",
    owner: "native",
    schedule: "Immediate; minimum 3 min between starts",
    description:
      "Validates local harness and task state; repairs generated summaries. Does not delete task worktrees or run hosted GitHub CI.",
  },
  {
    id: "git-background",
    label: "Automatic workspace Git",
    owner: "native",
    schedule: "Startup 1s; watcher cooldown 5 min; eligible 60s opportunities",
    description: "One cleanup-then-pull job. Explicit Git requests are not automatic runs.",
  },
  {
    id: "remote-ci",
    label: "Remote CI monitor",
    owner: "native",
    schedule: "Immediate; minimum 60s while task-linked requests exist",
    description: "Execution health is separate from observed CI verdicts.",
  },
  {
    id: "retention",
    label: "Task and system temp folder cleanup",
    owner: "native",
    schedule: "Immediate at open/resume; hourly after completion",
    description:
      "Removes eligible closed-task worktrees, scratch, origin-only feature branches and old items in the system temp folder using App Settings retention periods. Local branches and workspace folders stay; success may remove nothing.",
  },
  {
    id: "process-cleanup",
    label: "Stale dev-process cleanup",
    owner: "frontend",
    schedule: "Startup + eligible native minute opportunities; 10 min cooldown",
    description:
      "Safely stops eligible leftover task-testing processes. Success may mean no process was stopped.",
  },
  {
    id: "storage-usage",
    label: "Storage usage estimates",
    owner: "native",
    schedule: "Initial; 5 min after completion",
    description:
      "Estimates disk space used, not space you can reclaim. Opening Files or Scheduler never requests a scan.",
  },
  {
    id: "heartbeat",
    label: "Native lifecycle heartbeat",
    owner: "native",
    schedule: "5 min",
    description:
      "Periodically writes a bounded native-app diagnostic log entry to help troubleshoot lifecycle gaps. Success means the entry was written, not that the UI is responsive or tasks are healthy. Does not restart or recover sessions or jobs.",
  },
  {
    id: "memory",
    label: "Memory snapshot sampling",
    owner: "frontend",
    schedule: "60s after completion",
    description: "Verified footprint collection; the age-display clock is not a job.",
  },
  {
    id: "task-reconcile",
    label: "Task launch queue",
    owner: "frontend",
    schedule: "Immediate then 2s; one attempt in flight",
    description:
      "Processes already-authorized task-start and successor requests through normal launch gates. Success means the queue check completed, not that a task launched, is ready, or the queue is empty.",
  },
  {
    id: "session-liveness",
    label: "Quiet-turn status checks",
    owner: "frontend",
    schedule: "15s opportunities after 20s quiet; bounded response deadline",
    description:
      "Checks quiet active turns for a matching RPC state reply. Only confirmed inactive state can settle a turn; never restarts or replays work.",
  },
] as const;

export function projectSchedulerRows(
  observations: JobObservation[],
  workspaceRoot: string | null,
  nativeAvailable: boolean,
) {
  return SCHEDULER_JOBS.map((definition) => {
    const instances = observations.filter(
      (cell) =>
        cell.jobId === definition.id &&
        (cell.workspaceRoot === null || cell.workspaceRoot === workspaceRoot),
    );
    const active = instances.filter((cell) => cell.active);
    const latest =
      instances
        .flatMap((cell) => (cell.latest ? [{ attempt: cell.latest, instance: cell.instance }] : []))
        .sort((a, b) => b.attempt.id - a.attempt.id)[0] ?? null;
    const running = active.filter((cell) => cell.current !== null);
    return {
      ...definition,
      instances,
      activeCount: active.length,
      latest,
      running,
      schedule:
        active[0]?.schedule ?? instances[instances.length - 1]?.schedule ?? definition.schedule,
      state:
        definition.owner === "native" && !nativeAvailable
          ? "Unavailable"
          : running.length
            ? "Running"
            : active.length
              ? latest
                ? ((definition.id === "storage-usage"
                    ? storageExecutionLabel(latest.attempt)
                    : null) ??
                  {
                    success: "Success",
                    failure: "Failure",
                    incomplete: "Incomplete",
                    cancelled: "Cancelled",
                    unavailable: "Unavailable",
                  }[latest.attempt.outcome ?? "unavailable"])
                : "Never run"
              : "Inactive",
    };
  });
}
