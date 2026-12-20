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

export const AUTO_SYNC_SKIPPED = "Automatic workspace Git sync skipped.";

export interface WorkspaceGitSyncTarget {
  workspaceRoot: string;
  generation: number;
}

export interface WorkspaceGitBackgroundSnapshot {
  workspaceRoot: string | null;
  generation: number;
  sequence: number;
  enabled: boolean;
  running: boolean;
  lastAttemptAt: number | null;
  refreshOpportunity: number;
  outcome: WorkspaceGitBackgroundOutcome | null;
  lockObservation?: GitIndexLockObservation | null;
}
