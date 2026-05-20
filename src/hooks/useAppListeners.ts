// Harness listener + file-watcher startup on mount.
// Extracted from useAppLifecycle (effects #2 and #3).
import { useEffect } from "react";
import { store } from "../store/store";
import { startHarnessListener } from "../store/harnessListener";
import { startFileWatcherListener } from "../store/fileWatcherListener";

export function useAppListeners() {
  // Effect #2: Start harness listener on mount
  useEffect(() => {
    let cancelled = false;
    let cleanup: (() => void) | undefined;
    startHarnessListener(store.dispatch, store.getState).then((fn) => {
      if (!cancelled) cleanup = fn;
      else fn();
    });
    return () => {
      cancelled = true;
      cleanup?.();
    };
  }, []);

  // Effect #3: Start file watcher listener on mount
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
