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

export interface WorkspaceGitBackgroundSnapshot {
  workspaceRoot: string | null;
  generation: number;
  revision: number | null;
  sequence: number;
  enabled: boolean;
  running: boolean;
  lastAttemptAt: number | null;
  refreshOpportunity: number;
  outcome: WorkspaceGitBackgroundOutcome | null;
  lockObservation?: GitIndexLockObservation | null;
}
