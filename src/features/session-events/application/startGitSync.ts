import { AUTO_SYNC_SKIPPED, type WorkspaceGitSyncTarget } from "../../../shared/gitBackground";
import type { SessionEffects } from "./contracts";

interface StartGitSyncPorts {
  readRequest(): WorkspaceGitSyncTarget | null;
  readDiagnostic(): object | null;
  start(request: WorkspaceGitSyncTarget): Promise<string>;
  publishIssue(issue: { severity: "warning" | "error"; message: string; retryable: boolean }): void;
  clearDiagnostic(): void;
  refreshStatus(): void;
}

function isGitIndexLockContention(message: string): boolean {
  const normalized = message.replace(/\\/g, "/").toLowerCase();
  return (
    normalized.includes("unable to create") &&
    normalized.includes(".git/index.lock") &&
    normalized.includes("file exists")
  );
}

export function createStartGitSync(
  ports: StartGitSyncPorts,
  workspaceRoot?: string | null,
): Pick<SessionEffects, "gitEnabled" | "startGitSync" | "gitSucceeded" | "gitFailed"> {
  const admission = () => {
    const request = ports.readRequest();
    return workspaceRoot == null || request?.workspaceRoot === workspaceRoot ? request : null;
  };
  let startedAdmission: WorkspaceGitSyncTarget | null = null;
  let diagnosticAtStart: object | null = null;
  const routeIssue = (message: string) =>
    ports.publishIssue({
      severity: message.startsWith("⚠️") ? "warning" : "error",
      message,
      retryable: isGitIndexLockContention(message),
    });

  return {
    gitEnabled: () => !!admission(),
    startGitSync: () => {
      startedAdmission = admission();
      diagnosticAtStart = ports.readDiagnostic();
      return startedAdmission ? ports.start(startedAdmission) : Promise.resolve(AUTO_SYNC_SKIPPED);
    },
    gitSucceeded: (message) => {
      if (!startedAdmission || admission() !== startedAdmission || message === AUTO_SYNC_SKIPPED)
        return;
      if (ports.readDiagnostic() === diagnosticAtStart) {
        if (message.startsWith("⚠️")) routeIssue(message);
        else ports.clearDiagnostic();
      }
      ports.refreshStatus();
    },
    gitFailed: (error) => {
      if (!startedAdmission || admission() !== startedAdmission) return;
      const message = error instanceof Error ? error.message : String(error);
      if (ports.readDiagnostic() === diagnosticAtStart)
        routeIssue(`Pi git sync failed: ${message}`);
      ports.refreshStatus();
    },
  };
}
