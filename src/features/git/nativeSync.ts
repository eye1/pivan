import { autoSyncEnvironmentAllowed } from "../../shared/workspaceAutoSync";

export function isNativePiGitSyncEnabled(): boolean {
  return autoSyncEnvironmentAllowed(import.meta.env);
}
