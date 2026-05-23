// File-watcher startup on mount.
// Extracted from useAppLifecycle.
import { useEffect } from "react";
import { store } from "../store/store";
import { startFileWatcherListener } from "../store/fileWatcherListener";

export function useAppListeners() {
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
}
