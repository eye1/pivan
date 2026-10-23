import type { GitIndexLockObservation } from "./git";

interface WorkspaceGitBackgroundOutcome {
  id: number;
  reason: string;
  status: "success" | "skipped" | "error";
  messages: string[];
  error: string | null;
  failureCount: number;
  completedAt: number;
}

/** Native facts only; reading/subscribing cannot start or stop Git work. */
export interface WorkspaceGitBackgroundSnapshot {
  workspaceRoot: string | null;
  generation: number;
  revision: number | null;
  sequence: number;
  enabled: boolean;
  running: boolean;
  lastAttemptAt: number | null;
  /** Eligible native minute tick; a hint to the independent frontend process owner. */
  refreshOpportunity: number;
  outcome: WorkspaceGitBackgroundOutcome | null;
  /** Optional for older native producers; missing means unknown, never absent. */
  lockObservation?: GitIndexLockObservation | null;
}
