export interface WorkspaceAutoSyncPreference {
  workspaceRoot: string;
  enabled: boolean;
  revision: number;
}

export const AUTO_SYNC_SKIPPED = "Automatic workspace Git sync skipped.";

export function autoSyncEnvironmentAllowed(env: {
  DEV?: boolean;
  VITE_PIVAN_DEV_NATIVE_GIT_SYNC?: string;
}): boolean {
  return (
    !env.DEV ||
    ["1", "true", "yes", "on"].includes(
      (env.VITE_PIVAN_DEV_NATIVE_GIT_SYNC ?? "").trim().toLowerCase(),
    )
  );
}
