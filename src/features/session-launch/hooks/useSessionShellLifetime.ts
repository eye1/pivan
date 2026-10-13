import { useEffect } from "react";
import { sessionShellLifetime } from "../../../lib/sessionShellLifetime";
import type { SessionShellLifetimeRole } from "../../../shared/diagnostics/memoryDiagnosticExport";

function useObservation(role: SessionShellLifetimeRole, target: object | null) {
  useEffect(() => {
    sessionShellLifetime.observe(role, target);
  }, [role, target]);
}

/** Commit-only observers, each in a separate scope outside the provider render. */
export function useSessionShellLifetime(
  workspaceSummary: object | null,
  renamePiSession: object,
  openPiSession: object,
) {
  useObservation("workspaceSummary", workspaceSummary);
  useObservation("renamePiSession", renamePiSession);
  useObservation("openPiSession", openPiSession);
}
