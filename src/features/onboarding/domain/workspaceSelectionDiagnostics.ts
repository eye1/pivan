import type { WorkspaceSelectionDiagnostics } from "../../../types/workspaceSelectionDiagnostics";

const OUTCOMES = {
  homeUnavailable: "State home unavailable",
  missing: "State file not found",
  metadataError: "Cannot inspect state file",
  readError: "Cannot read state file",
  malformedJson: "State file contains malformed JSON",
  invalidSelection: "State file has no valid workspaceRoot value",
  read: "Selected path read successfully",
};

export function formatWorkspaceSelectionDiagnostics(
  diagnostics: WorkspaceSelectionDiagnostics | undefined,
): string {
  if (!diagnostics?.firstAttempt) return "Workspace selection: no persisted-state read captured.";
  const lines = [
    "Workspace selection diagnostics (this process)",
    "First read is retained even if later reads succeed. No raw file contents are included.",
  ];
  for (const [label, attempt] of [
    ["First read", diagnostics.firstAttempt],
    ["Latest read", diagnostics.latestAttempt],
  ] as const) {
    if (!attempt) continue;
    lines.push(
      `${label}: ${OUTCOMES[attempt.outcome]}`,
      `State file: ${attempt.statePath ?? "unresolved"}`,
    );
    if (attempt.detail) lines.push(`Details: ${attempt.detail}`);
    if (attempt.osError !== null) lines.push(`OS error: ${attempt.osError}`);
    if (attempt.workspaceRoot) lines.push(`Selected path: ${attempt.workspaceRoot}`);
    if (attempt.workspaceValid !== null) {
      lines.push(
        `Workspace markers: ${attempt.workspaceValid ? "valid" : "not valid or inaccessible"}`,
      );
    }
    if (attempt.legacyRecovery) lines.push(`Legacy recovery: ${attempt.legacyRecovery}`);
  }
  return lines.join("\n");
}
