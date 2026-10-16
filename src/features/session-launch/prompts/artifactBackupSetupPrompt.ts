import type { ArtifactBackupProjection } from "../../../shared/artifactBackup";
import { renderWorkspacePromptTemplate } from "../../../lib/workspacePromptRenderer";
import { readWorkspacePromptTemplate } from "../../../services/promptTemplates";

// A fixed-key projection, never an arbitrary config/status serialization. Raw error
// text and unrelated run targets cannot enter the model's context.
export function artifactBackupHelpSnapshot(root: string, projection: ArtifactBackupProjection) {
  const snapshot = projection.root === root ? projection.snapshot : null;
  const preference = snapshot?.workspaceRoot === root ? snapshot.preference : null;
  const known = preference?.workspaceRoot === root && !projection.applying && !snapshot?.error;
  const configuration = known ? preference.configuration : null;
  const outcome = snapshot?.outcome;
  const target = configuration ? `${configuration.remote}:${configuration.folder}` : null;
  const currentOutcome =
    outcome?.run.workspaceRoot === root && outcome.run.target === target ? outcome : null;
  return {
    workspaceRoot: safeString(root, 1024),
    configurationState: !configuration
      ? "unavailable"
      : configuration.remote && configuration.folder
        ? "configured"
        : "unconfigured",
    backend: configuration?.remote ? "drive" : "unavailable",
    remoteAlias: safeString(configuration?.remote, 128),
    relativeDestination: safeString(configuration?.folder, 512),
    automationEnabled: configuration?.enabled ?? "unknown",
    lastVerifiedSuccess:
      known &&
      preference.lastSuccessAt !== null &&
      Number.isFinite(preference.lastSuccessAt) &&
      Math.abs(preference.lastSuccessAt) <= 8.64e15
        ? new Date(preference.lastSuccessAt).toISOString()
        : "unknown",
    latestFailureCategory:
      projection.root !== root || projection.applying
        ? "unknown"
        : projection.error || snapshot?.error
          ? "configuration-or-status-unavailable"
          : !configuration
            ? "unknown"
            : currentOutcome?.error
              ? "backup-failed-partial-effects-possible"
              : "none-observed",
  };
}

function safeString(value: string | null | undefined, limit: number): string {
  if (!value) return "unknown";
  // Reject URLs and credential-shaped values entirely rather than echoing part
  // of an authenticated URL or truncating a secret. Other strings remain data.
  if (
    value.length > limit ||
    Array.from(value).some((character) => {
      const code = character.codePointAt(0)!;
      return (
        code <= 31 ||
        (code >= 127 && code <= 159) ||
        (code >= 0x2028 && code <= 0x202e) ||
        (code >= 0x2066 && code <= 0x2069)
      );
    }) ||
    /:\/\/|(?:token|password|secret|authorization|bearer)\s*[:= ]|sk-|ghp_|github_pat_/i.test(value)
  ) {
    return "unavailable-unsafe-or-oversized-value";
  }
  return value;
}

export async function buildArtifactBackupSetupPrompt(
  root: string,
  projection: ArtifactBackupProjection,
): Promise<string> {
  const snapshot = artifactBackupHelpSnapshot(root, projection);
  const template = await readWorkspacePromptTemplate("artifact-backup-setup");
  // Escape Markdown/HTML delimiters as JSON Unicode escapes. Untrusted path text
  // cannot terminate a data line, create a heading/fence or replace placeholders.
  const data = JSON.stringify(snapshot).replace(
    /[<>&`*_#]/g,
    (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
  return renderWorkspacePromptTemplate(template, ["snapshot"], ["snapshot"], { snapshot: data });
}
