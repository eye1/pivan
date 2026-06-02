// Lifecycle effects for App.tsx — keyboard shortcuts, global event listeners.
// Extracted to satisfy the no-app-tsx-prop-relay rule: App.tsx must not call useEffect.
import { useEffect } from "react";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import type { RootState } from "../store/store";
import { userAiMessagesPickerShown, userRecentsPickerShown } from "../store/slices/uiPrefsSlice";
import {
  setPerformanceTraceWorkspaceRoot,
  startMainThreadStallMonitor,
} from "../lib/performanceTrace";

export function useAppLifecycle() {
  const dispatch = useAppDispatch();
  const workspaceRoot = useAppSelector((s: RootState) => s.workspace.summary?.root ?? null);

  useEffect(() => {
    setPerformanceTraceWorkspaceRoot(workspaceRoot);
  }, [workspaceRoot]);

  useEffect(() => startMainThreadStallMonitor(), []);

  // T083/T135 — picker shortcuts (capture phase so they work with Pi input focused)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "e") {
        e.preventDefault();
        e.stopPropagation();
        if (e.shiftKey) {
          dispatch(userAiMessagesPickerShown());
        } else {
          dispatch(userRecentsPickerShown());
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [dispatch]);
}
