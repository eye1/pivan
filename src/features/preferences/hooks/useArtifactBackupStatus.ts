import { useEffect } from "react";
import { nanoid } from "@reduxjs/toolkit";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import { onArtifactBackup } from "../../../services/artifactBackup";
import { isArtifactBackupSnapshot } from "../../../shared/artifactBackup";
import { readArtifactBackupStatus } from "../../../store/thunks/artifactBackupThunks";
import {
  artifactBackupObservationStarted,
  artifactBackupObservationRetired,
  artifactBackupConnected,
  artifactBackupObservationFailed,
  artifactBackupReceived,
} from "../../../store/slices/uiPrefsSlice";

// One unconditional EditorArea lifetime, independent of Settings and body navigation.
export function useArtifactBackupStatus() {
  const dispatch = useAppDispatch();
  const root = useAppSelector((state) => state.workspace.summary?.root ?? null);
  const reconnect = useAppSelector((state) => state.uiPrefs.artifactBackup.reconnectRevision);
  useEffect(() => {
    const observerId = nanoid();
    dispatch(artifactBackupObservationStarted({ root, observerId }));
    if (!root) return;
    let disposed = false;
    let stop: (() => void) | undefined;
    void onArtifactBackup((snapshot) => {
      if (disposed) return;
      if (snapshot?.workspaceRoot && snapshot.workspaceRoot !== root) return;
      if (!isArtifactBackupSnapshot(snapshot)) {
        dispatch(artifactBackupObservationFailed({ observerId, source: "read" }));
      } else if (snapshot.workspaceRoot === root) {
        dispatch(artifactBackupReceived({ snapshot, observerId }));
      }
    })
      .then((unlisten) => {
        if (disposed) {
          unlisten();
          return;
        }
        stop = unlisten;
        dispatch(artifactBackupConnected({ observerId }));
        void dispatch(readArtifactBackupStatus({ root, observerId }));
      })
      .catch(() => {
        if (disposed) return;
        dispatch(artifactBackupObservationFailed({ observerId, source: "subscription" }));
        // Snapshot availability is useful, but cannot certify a failed subscription recovered.
        void dispatch(readArtifactBackupStatus({ root, observerId }));
      });
    return () => {
      disposed = true;
      dispatch(artifactBackupObservationRetired({ observerId }));
      stop?.();
    };
  }, [dispatch, root, reconnect]);
}
