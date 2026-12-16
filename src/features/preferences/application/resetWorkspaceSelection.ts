type WorkspaceResetOutcome =
  { kind: "restarting"; message: string } | { kind: "failed"; message: string };

export function createWorkspaceReset(resetAndRestart: () => Promise<void>) {
  let busy = false;

  async function reset(): Promise<WorkspaceResetOutcome> {
    try {
      await resetAndRestart();
      return { kind: "restarting", message: "Workspace selection cleared. Restarting Pivan…" };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      busy = false;
      return { kind: "failed", message: `Failed to reset workspace selection: ${message}` };
    }
  }

  return function confirm(): Promise<WorkspaceResetOutcome> | null {
    if (busy) return null;
    busy = true;
    return reset();
  };
}
