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
interface ArtifactBackupRecovery {
  id: number;
  revision: number;
  target: string;
  status: "preparing" | "guided" | "verifying" | "verified" | "failed" | "cancelled" | "expired";
  command: string | null;
  error?: string | null;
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
  recovery?: ArtifactBackupRecovery | null;
  outcome: {
    authenticationRejected?: boolean;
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
// Reject malformed transport before it enters the acknowledged projection. Error text in a
// valid snapshot is native-curated; arbitrary rejected invoke/listen exceptions are never shown.
export function isArtifactBackupSnapshot(value: unknown): value is ArtifactBackupSnapshot {
  const record = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
  const integer = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
  const nullableText = (v: unknown) => v === null || typeof v === "string";
  const run = (v: unknown) =>
    record(v) &&
    integer(v.id) &&
    typeof v.workspaceRoot === "string" &&
    typeof v.target === "string" &&
    integer(v.startedAt) &&
    ["event", "hourly", "manual"].includes(String(v.reason));
  if (
    !record(value) ||
    !nullableText(value.workspaceRoot) ||
    !integer(value.generation) ||
    !integer(value.sequence) ||
    !nullableText(value.error) ||
    !(value.running === null || run(value.running)) ||
    !(value.queued === null || ["event", "hourly", "manual"].includes(String(value.queued))) ||
    !(value.earliestStartAt === null || integer(value.earliestStartAt))
  )
    return false;
  const p = value.preference;
  if (
    p !== null &&
    (!record(p) ||
      p.workspaceRoot !== value.workspaceRoot ||
      !integer(p.revision) ||
      !(p.lastSuccessAt === null || integer(p.lastSuccessAt)) ||
      !record(p.configuration) ||
      typeof p.configuration.enabled !== "boolean" ||
      typeof p.configuration.remote !== "string" ||
      typeof p.configuration.folder !== "string")
  )
    return false;
  const recovery = value.recovery;
  if (
    recovery !== undefined &&
    recovery !== null &&
    (!record(recovery) ||
      !integer(recovery.id) ||
      !integer(recovery.revision) ||
      typeof recovery.target !== "string" ||
      !nullableText(recovery.command) ||
      (recovery.error !== undefined && !nullableText(recovery.error)) ||
      !["preparing", "guided", "verifying", "verified", "failed", "cancelled", "expired"].includes(
        String(recovery.status),
      ))
  )
    return false;
  const o = value.outcome;
  if (o !== null) {
    if (
      !record(o) ||
      !run(o.run) ||
      !integer(o.completedAt) ||
      !nullableText(o.error) ||
      (o.authenticationRejected !== undefined && typeof o.authenticationRejected !== "boolean")
    )
      return false;
    if (
      o.result !== null &&
      (!record(o.result) ||
        !["verified", "identical", "uploaded", "replaced", "excluded"].every((key) =>
          integer((o.result as Record<string, unknown>)[key]),
        ))
    )
      return false;
  }
  return true;
}

interface ArtifactBackupObservation {
  id: string;
  readError: string | null;
  subscriptionError: string | null;
}
export interface ArtifactBackupProjection {
  observation: ArtifactBackupObservation | null;
  reconnectRevision: number;
  root: string | null;
  snapshot: ArtifactBackupSnapshot | null;
  aliases: string[];
  aliasesRequestId: string | null;
  aliasesError: string | null;
  requestId: string | null;
  applying: boolean;
  error: string | null;
}
