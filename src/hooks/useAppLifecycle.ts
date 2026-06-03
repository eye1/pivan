// Lifecycle effects for App.tsx — keyboard shortcuts, global event listeners.
// Extracted to satisfy the no-app-tsx-prop-relay rule: App.tsx must not call useEffect.
import { useEffect } from "react";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import type { RootState } from "../store/store";
import {
  userAiMessagesPickerShown,
  userAiMessagesPickerThinkingToggled,
  userRecentsPickerShown,
} from "../store/slices/uiPrefsSlice";
import { userToggleCockpit } from "../store/thunks/tabsThunks";
import {
  setPerformanceTraceWorkspaceRoot,
  startMainThreadStallMonitor,
} from "../lib/performanceTrace";

export function useAppLifecycle() {
  const dispatch = useAppDispatch();
  const workspaceRoot = useAppSelector((s: RootState) => s.workspace.summary?.root ?? null);
  const aiMessagesPickerVisible = useAppSelector(
    (s: RootState) => s.uiPrefs.aiMessagesPickerVisible,
  );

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
          dispatch(
            aiMessagesPickerVisible
              ? userAiMessagesPickerThinkingToggled()
              : userAiMessagesPickerShown(),
          );
        } else {
          dispatch(userRecentsPickerShown());
        }
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        e.stopPropagation();
        void dispatch(userToggleCockpit());
      }
    };
    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [aiMessagesPickerVisible, dispatch]);
}
