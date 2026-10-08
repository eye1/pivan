// File-watcher startup on mount.
// Extracted from useAppLifecycle.
import { useEffect } from "react";
import { listenForNotificationSessions } from "../app/events/remoteCiNotifications";
import { store, type RootState } from "../store/store";
import {
  startFileWatcherListener,
  startFileWatcherScope,
  syncNativeGitStartupForWorkspaceRoot,
} from "../app/events/fileWatcher";
import { useAppSelector } from "../store/hooks";
import { applyWorkspaceAutoSync } from "../store/thunks/workspaceAutoSyncThunks";
import { selectWorkspaceAutoSyncEnabled } from "../store/selectors/uiPrefsSelectors";

export function useAppListeners() {
  const workspaceRoot = useAppSelector((state: RootState) => state.workspace.summary?.root ?? null);

  const autoSyncEnabled = useAppSelector(selectWorkspaceAutoSyncEnabled);
  useEffect(() => {
    void store.dispatch(applyWorkspaceAutoSync());
  }, [workspaceRoot]);

  useEffect(() => listenForNotificationSessions(store.dispatch, store.getState), []);

  useEffect(() => startFileWatcherScope(store.getState, store.subscribe, store.dispatch), []);

  // Start file watcher listener on mount
  useEffect(() => {
    let cancelled = false;
    let cleanup: (() => void) | undefined;
    startFileWatcherListener(store.dispatch, store.getState).then((fn) => {
      if (!cancelled) cleanup = fn;
      else fn();
    });
    return () => {
      cancelled = true;
      cleanup?.();
    };
  }, []);

  useEffect(() => {
    syncNativeGitStartupForWorkspaceRoot(store.dispatch, store.getState, workspaceRoot);
  }, [workspaceRoot, autoSyncEnabled]);
}
