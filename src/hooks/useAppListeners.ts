// File-watcher startup on mount.
// Extracted from useAppLifecycle.
import { useEffect } from "react";
import { store, type RootState } from "../store/store";
import {
  startFileWatcherListener,
  syncNativeGitStartupForWorkspaceRoot,
} from "../store/fileWatcherListener";
import { useAppSelector } from "../store/hooks";

export function useAppListeners() {
  const workspaceRoot = useAppSelector((state: RootState) => state.workspace.summary?.root ?? null);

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
  }, [workspaceRoot]);
}
