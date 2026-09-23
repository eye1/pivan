import type { StartupReadinessPolicy, StartupReadinessWarning } from "./domain/startupReadiness";

type StartupDiagnosticsSnapshot = {
  capturedAt: string | null;
  checking: boolean;
  blockerCount: number;
  warnings: StartupReadinessWarning[];
};

const EMPTY_SNAPSHOT: StartupDiagnosticsSnapshot = {
  capturedAt: null,
  checking: false,
  blockerCount: 0,
  warnings: [],
};

let latestStartupDiagnostics: StartupDiagnosticsSnapshot = EMPTY_SNAPSHOT;

function cloneWarning(warning: StartupReadinessWarning): StartupReadinessWarning {
  return { ...warning };
}

export function captureStartupDiagnostics(policy: StartupReadinessPolicy) {
  latestStartupDiagnostics = {
    capturedAt: new Date().toISOString(),
    checking: policy.checking,
    blockerCount: policy.blockers.length,
    warnings: policy.warnings.map(cloneWarning),
  };
}

export function getLatestStartupDiagnostics(): StartupDiagnosticsSnapshot {
  return {
    ...latestStartupDiagnostics,
    warnings: latestStartupDiagnostics.warnings.map(cloneWarning),
  };
}
