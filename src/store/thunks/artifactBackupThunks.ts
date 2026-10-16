import { createAsyncThunk } from "@reduxjs/toolkit";
import type { RootState } from "../store";
import type { ArtifactBackupConfiguration } from "../../shared/artifactBackup";
import {
  getArtifactBackup,
  reloadArtifactBackup,
  saveArtifactBackup,
  requestArtifactBackup,
  listArtifactBackupRemotes,
} from "../../services/artifactBackup";
import {
  artifactBackupRequested,
  artifactBackupReceived,
  artifactBackupAliasesReceived,
  artifactBackupFailed,
} from "../slices/uiPrefsSlice";

type Request =
  | { type: "read" | "reload" }
  | { type: "save"; configuration: ArtifactBackupConfiguration }
  | { type: "run" };
export const applyArtifactBackup = createAsyncThunk<void, Request>(
  "uiPrefs/applyArtifactBackup",
  async (request, { dispatch, getState, requestId }) => {
    const state = getState() as RootState;
    const root = state.workspace.summary?.root ?? null;
    const preference = state.uiPrefs.artifactBackup.snapshot?.preference;
    const revision = preference?.workspaceRoot === root ? preference.revision : undefined;
    dispatch(artifactBackupRequested({ root, requestId }));
    try {
      if (!root) throw new Error("Select a workspace to configure artifact backup");
      if ((request.type === "save" || request.type === "run") && revision === undefined)
        throw new Error("Reload artifact settings before making changes");
      const snapshot =
        request.type === "save"
          ? await saveArtifactBackup(root, revision!, request.configuration)
          : request.type === "run"
            ? await requestArtifactBackup(root, revision!)
            : request.type === "reload"
              ? await reloadArtifactBackup(root)
              : await getArtifactBackup(root);
      if ((getState() as RootState).workspace.summary?.root !== root) return;
      if (snapshot.workspaceRoot !== root)
        throw new Error("Workspace changed; reload artifact backup settings");
      dispatch(artifactBackupReceived({ snapshot, requestId }));
      if (request.type === "read" || request.type === "reload") {
        const aliases = await listArtifactBackupRemotes(root);
        if ((getState() as RootState).workspace.summary?.root === root)
          dispatch(artifactBackupAliasesReceived({ requestId, aliases }));
      }
    } catch (error) {
      if ((getState() as RootState).workspace.summary?.root !== root) return;
      dispatch(artifactBackupFailed({ requestId, error: String(error) }));
    }
  },
);
