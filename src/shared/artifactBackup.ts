export interface ArtifactBackupConfiguration {
  enabled: boolean;
  remote: string;
  folder: string;
}
export interface ArtifactBackupPreference {
  workspaceRoot: string;
  revision: number;
  configuration: ArtifactBackupConfiguration;
  lastSuccessAt: number | null;
}
type BackupReason = "event" | "hourly" | "manual";
interface BackupRun {
  id: number;
  workspaceRoot: string;
  target: string;
  startedAt: number;
  reason: BackupReason;
}
export interface ArtifactBackupSnapshot {
  workspaceRoot: string | null;
  generation: number;
  sequence: number;
  preference: ArtifactBackupPreference | null;
  error: string | null;
  running: BackupRun | null;
  queued: BackupReason | null;
  earliestStartAt: number | null;
  outcome: {
    run: BackupRun;
    completedAt: number;
    result: {
      verified: number;
      identical: number;
      uploaded: number;
      replaced: number;
      excluded: number;
    } | null;
    error: string | null;
  } | null;
}
export interface ArtifactBackupProjection {
  root: string | null;
  snapshot: ArtifactBackupSnapshot | null;
  aliases: string[];
  requestId: string | null;
  applying: boolean;
  error: string | null;
}
