import { createAsyncThunk } from "@reduxjs/toolkit";
import type { RootState } from "../store";
import {
  isArtifactBackupSnapshot,
  type ArtifactBackupConfiguration,
} from "../../shared/artifactBackup";
import {
  getArtifactBackup,
  reloadArtifactBackup,
  saveArtifactBackup,
  requestArtifactBackup,
  listArtifactBackupRemotes,
  recoverArtifactBackup,
} from "../../services/artifactBackup";
import {
  artifactBackupRequested,
  artifactBackupReceived,
  artifactBackupAliasesReceived,
  artifactBackupFailed,
  artifactBackupObservationFailed,
} from "../slices/uiPrefsSlice";

// Passive snapshot IO has its own lifetime/error source and never owns a Settings command.
export const readArtifactBackupStatus = createAsyncThunk<
  void,
  { root: string; observerId: string }
>("uiPrefs/readArtifactBackupStatus", async ({ root, observerId }, { dispatch, getState }) => {
  const current = () => {
    const state = getState() as RootState;
    return (
      state.workspace.summary?.root === root &&
      state.uiPrefs.artifactBackup.observation?.id === observerId
    );
  };
  if (!current()) return;
  try {
    const snapshot = await getArtifactBackup(root);
    if (!current()) return;
    if (!isArtifactBackupSnapshot(snapshot) || snapshot.workspaceRoot !== root)
      throw new Error("Unavailable backup snapshot");
    dispatch(artifactBackupReceived({ snapshot, observerId, statusRead: true }));
  } catch {
    if (current()) dispatch(artifactBackupObservationFailed({ observerId, source: "read" }));
  }
});

type Request =
  | { type: "read" | "reload" | "aliases" }
  | { type: "save"; configuration: ArtifactBackupConfiguration }
  | { type: "run" }
  | {
      type: "recover";
      root: string;
      revision: number;
      generation: number;
      action: "begin" | "finish" | "cancel";
      operation: number | null;
    };
export const applyArtifactBackup = createAsyncThunk<void, Request>(
  "uiPrefs/applyArtifactBackup",
  async (request, { dispatch, getState, requestId }) => {
    const state = getState() as RootState;
    const root = state.workspace.summary?.root ?? null;
    const preference = state.uiPrefs.artifactBackup.snapshot?.preference;
    const revision = preference?.workspaceRoot === root ? preference.revision : undefined;
    if (
      request.type === "recover" &&
      (state.uiPrefs.artifactBackup.applying ||
        root !== request.root ||
        revision !== request.revision ||
        state.uiPrefs.artifactBackup.snapshot?.generation !== request.generation)
    )
      return;
    dispatch(artifactBackupRequested({ root, requestId, aliasesOnly: request.type === "aliases" }));
    try {
      if (!root) throw new Error("Select a workspace to configure artifact backup");
      if (request.type === "aliases") {
        const aliases = await listArtifactBackupRemotes(root);
        if ((getState() as RootState).workspace.summary?.root === root)
          dispatch(artifactBackupAliasesReceived({ requestId, aliases, aliasesOnly: true }));
        return;
      }
      if ((request.type === "save" || request.type === "run") && revision === undefined)
        throw new Error("Reload artifact settings before making changes");
      const snapshot =
        request.type === "recover"
          ? await recoverArtifactBackup(
              root,
              request.revision,
              request.generation,
              request.action,
              request.operation,
            )
          : request.type === "save"
            ? await saveArtifactBackup(root, revision!, request.configuration)
            : request.type === "run"
              ? await requestArtifactBackup(root, revision!)
              : request.type === "reload"
                ? await reloadArtifactBackup(root)
                : await getArtifactBackup(root);
      if ((getState() as RootState).workspace.summary?.root !== root) return;
      if (!isArtifactBackupSnapshot(snapshot) || snapshot.workspaceRoot !== root)
        throw new Error("Unavailable backup snapshot");
      dispatch(
        artifactBackupReceived({ snapshot, requestId, statusRead: request.type === "read" }),
      );
      if (request.type === "read" || request.type === "reload") {
        const aliases = await listArtifactBackupRemotes(root);
        if ((getState() as RootState).workspace.summary?.root === root)
          dispatch(artifactBackupAliasesReceived({ requestId, aliases }));
      }
    } catch {
      if ((getState() as RootState).workspace.summary?.root !== root) return;
      dispatch(
        artifactBackupFailed({
          requestId,
          aliasesOnly: request.type === "aliases",
          error:
            "Artifact backup request unavailable; reload status or configuration after repair. Remote aliases may be unavailable in Settings.",
        }),
      );
    }
  },
);
