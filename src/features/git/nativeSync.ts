import { autoSyncEnvironmentAllowed } from "../../shared/workspaceAutoSync";

/** Build safety gate; callers must ALSO resolve the selected workspace preference. */
export function isNativePiGitSyncEnabled(): boolean {
  return autoSyncEnvironmentAllowed(import.meta.env);
}
