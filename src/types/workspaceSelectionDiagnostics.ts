type SelectionReadAttempt = {
  statePath: string | null;
  outcome:
    | "homeUnavailable"
    | "missing"
    | "metadataError"
    | "readError"
    | "malformedJson"
    | "invalidSelection"
    | "read";
  detail: string | null;
  osError: number | null;
  workspaceRoot: string | null;
  workspaceValid: boolean | null;
  legacyRecovery: string | null;
};

export type WorkspaceSelectionDiagnostics = {
  firstAttempt: SelectionReadAttempt | null;
  latestAttempt: SelectionReadAttempt | null;
};
