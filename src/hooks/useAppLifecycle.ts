// Lifecycle effects for App.tsx — keyboard shortcuts, global event listeners.
// Extracted to satisfy the no-app-tsx-prop-relay rule: App.tsx must not call useEffect.
import { useEffect } from "react";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import type { RootState } from "../store/store";
import type { SidebarView } from "../types";
import {
  sidebarHiddenSet,
  sidebarViewChanged,
  userAiMessagesPickerShown,
  userAiMessagesPickerThinkingToggled,
  userRecentsPickerShown,
} from "../store/slices/uiPrefsSlice";
import {
  setPerformanceTraceWorkspaceRoot,
  startMainThreadStallMonitor,
} from "../lib/performanceTrace";

const SIDEBAR_TAB_SHORTCUTS: Record<string, SidebarView> = {
  "1": "tasks",
  "2": "project",
  "3": "diff",
  "4": "pi-sessions",
};

export function useAppLifecycle() {
  const dispatch = useAppDispatch();
  const workspaceRoot = useAppSelector((s: RootState) => s.workspace.summary?.root ?? null);
  const aiMessagesPickerVisible = useAppSelector(
    (s: RootState) => s.uiPrefs.aiMessagesPickerVisible,
  );
  const sidebarView = useAppSelector((s: RootState) => s.uiPrefs.sidebarView);
  const sidebarHidden = useAppSelector((s: RootState) => s.uiPrefs.sidebarHidden);

  useEffect(() => {
    setPerformanceTraceWorkspaceRoot(workspaceRoot);
  }, [workspaceRoot]);

  useEffect(() => startMainThreadStallMonitor(), []);

  // T083/T135/T262 — global shortcuts (capture phase so they work with Pi input focused)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const sidebarViewShortcut = SIDEBAR_TAB_SHORTCUTS[e.key];
      if (e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && sidebarViewShortcut) {
        e.preventDefault();
        e.stopPropagation();
        // T374 — Sidebar numeric shortcuts act as quick expand/collapse toggles:
        //   hidden -> reveal and select the requested tab;
        //   visible + different tab -> switch to the requested tab;
        //   visible + already active tab -> collapse the Sidebar.
        // Hidden state takes precedence over the same-tab case so a collapsed Sidebar
        // always expands, even when the requested tab is already the active sidebarView.
        if (sidebarHidden) {
          if (sidebarView !== sidebarViewShortcut) {
            dispatch(sidebarViewChanged(sidebarViewShortcut));
          }
          dispatch(sidebarHiddenSet(false));
        } else if (sidebarView === sidebarViewShortcut) {
          dispatch(sidebarHiddenSet(true));
        } else {
          dispatch(sidebarViewChanged(sidebarViewShortcut));
        }
        return;
      }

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
    };
    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [aiMessagesPickerVisible, dispatch, sidebarHidden, sidebarView]);
}
