import type { RememberedSession, RestoreStep } from "../domain/sessionRestore";

const SESSION_RESTORE_CONCURRENCY = 4;

export type SessionRestoreOutcome =
  | { entry: RememberedSession; status: "restored"; continueRequested: boolean }
  | { entry: RememberedSession; status: "skipped"; reason: string };

export interface SessionRestoreCapabilities {
  isCurrent(): boolean;
  fileAvailable(path: string): Promise<boolean>;
  isOpen(path: string): boolean;
  openSession(entry: RememberedSession, sendContinue: boolean): Promise<string | null>;
  openTask(entry: RememberedSession, sendContinue: boolean): Promise<string | null>;
}

const SKIP_REASONS = {
  "already-open": "already open",
  duplicate: "listed twice",
} as const;

async function restoreStep(
  step: RestoreStep,
  capabilities: SessionRestoreCapabilities,
): Promise<SessionRestoreOutcome> {
  const { entry } = step;
  if (step.action === "skip") {
    return { entry, status: "skipped", reason: SKIP_REASONS[step.reason] };
  }
  try {
    if (!(await capabilities.fileAvailable(entry.path))) {
      return { entry, status: "skipped", reason: "session file not found" };
    }
    if (!capabilities.isCurrent()) return { entry, status: "skipped", reason: "workspace changed" };
    if (capabilities.isOpen(entry.path)) {
      return { entry, status: "skipped", reason: "already open" };
    }
    const failure =
      step.action === "resume-task"
        ? await capabilities.openTask(entry, step.sendContinue)
        : await capabilities.openSession(entry, step.sendContinue);
    return failure
      ? { entry, status: "skipped", reason: failure }
      : { entry, status: "restored", continueRequested: step.sendContinue };
  } catch (error) {
    return {
      entry,
      status: "skipped",
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function runSessionRestore(
  steps: readonly RestoreStep[],
  capabilities: SessionRestoreCapabilities,
  concurrency = SESSION_RESTORE_CONCURRENCY,
): Promise<SessionRestoreOutcome[]> {
  const outcomes = new Array<SessionRestoreOutcome>(steps.length);
  let next = 0;
  async function worker() {
    while (next < steps.length && capabilities.isCurrent()) {
      const index = next++;
      outcomes[index] = await restoreStep(steps[index], capabilities);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, steps.length) }, worker));
  return outcomes.filter((outcome) => outcome !== undefined);
}
