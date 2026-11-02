import type { ArtifactBackupProjection } from "../../../shared/artifactBackup";

export function artifactBackupIssue(
  root: string | null,
  projection: ArtifactBackupProjection,
  formatTime: (at: number) => string = (at) => `${at} ms since Unix epoch`,
) {
  const time = (at: number | null | undefined) =>
    at != null && Number.isFinite(at) ? formatTime(at) : "Unknown";
  if (!root || projection.root !== root) return null;
  const snapshot = projection.snapshot?.workspaceRoot === root ? projection.snapshot : null;
  const preference = snapshot?.preference?.workspaceRoot === root ? snapshot.preference : null;
  const configuration = preference?.configuration;
  const target =
    configuration?.remote && configuration.folder
      ? `${configuration.remote}:${configuration.folder}`
      : null;
  // Native retires outcomes on target changes; also defend the presentation boundary.
  const outcome =
    snapshot?.outcome?.run.workspaceRoot === root &&
    (!target || snapshot.outcome.run.target === target)
      ? snapshot.outcome
      : null;
  const issues = [
    projection.observation?.subscriptionError,
    projection.observation?.readError,
    projection.error,
    projection.aliasesError,
    snapshot?.error,
    outcome?.error,
  ].filter((error): error is string => typeof error === "string" && Boolean(error.trim()));
  if (issues.length === 0) return null;
  const failed = Boolean(outcome?.error?.trim());
  const lines = [
    "Artifact Drive backup",
    ...new Set(issues),
    `Workspace: ${root}`,
    `Configured destination: ${target ?? "Not configured / unavailable"}`,
  ];
  if (outcome) {
    lines.push(
      `Captured attempt: ${outcome.run.id}`,
      `Captured workspace: ${outcome.run.workspaceRoot}`,
      `Captured destination: ${outcome.run.target}`,
      `Started: ${time(outcome.run.startedAt)}`,
      `Completed: ${time(outcome.completedAt)}`,
    );
    if (outcome.result) {
      const result = outcome.result;
      lines.push(
        `Known counts: ${result.verified} verified, ${result.identical} identical, ${result.uploaded} uploaded, ${result.replaced} replaced, ${result.excluded} excluded.`,
      );
    }
    if (failed)
      lines.push(
        "Latest attempt failed; partial remote effects may remain. Known counts are not a rollback or a complete effect inventory.",
      );
  }
  if (snapshot?.running)
    lines.push(
      `Running attempt: ${snapshot.running.id} — ${snapshot.running.workspaceRoot} → ${snapshot.running.target}; started ${time(snapshot.running.startedAt)}. This is not recovery.`,
    );
  if (snapshot?.queued)
    lines.push(
      `Queued: ${snapshot.queued}; earliest start ${time(snapshot.earliestStartAt)}. This is not recovery.`,
    );
  lines.push(
    `Previous verified success for configured destination: ${preference?.lastSuccessAt != null ? time(preference.lastSuccessAt) : "Never verified / unavailable"}`,
  );
  return {
    label: failed ? "Backup failed" : "Backup unavailable",
    ariaLabel: `Artifact Drive backup ${failed ? "failed" : "unavailable"}`,
    tooltip: lines.join("\n"),
    recoveryScope:
      preference &&
      snapshot &&
      target &&
      !snapshot.error &&
      failed &&
      outcome?.authenticationRejected === true
        ? { root, revision: preference.revision, generation: snapshot.generation, target }
        : null,
  };
}
