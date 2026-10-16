import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { ArtifactBackupConfiguration, ArtifactBackupSnapshot } from "../shared/artifactBackup";

export const reloadArtifactBackup = (workspaceRoot: string) =>
  invoke<ArtifactBackupSnapshot>("reload_artifact_backup", { workspaceRoot });
export const getArtifactBackup = (workspaceRoot: string) =>
  invoke<ArtifactBackupSnapshot>("get_artifact_backup", { workspaceRoot });
export const saveArtifactBackup = (
  workspaceRoot: string,
  revision: number,
  configuration: ArtifactBackupConfiguration,
) =>
  invoke<ArtifactBackupSnapshot>("save_artifact_backup", {
    workspaceRoot,
    revision,
    configuration,
  });
export const requestArtifactBackup = (workspaceRoot: string, revision: number) =>
  invoke<ArtifactBackupSnapshot>("request_artifact_backup", { workspaceRoot, revision });
export const listArtifactBackupRemotes = (workspaceRoot: string) =>
  invoke<string[]>("list_artifact_backup_remotes", { workspaceRoot });
export const onArtifactBackup = (callback: (snapshot: ArtifactBackupSnapshot) => void) =>
  listen<ArtifactBackupSnapshot>("artifact-backup", (event) => callback(event.payload));
