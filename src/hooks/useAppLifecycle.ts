// Lifecycle effects for App.tsx — keyboard shortcuts, global event listeners.
// Extracted to satisfy the no-app-tsx-prop-relay rule: App.tsx must not call useEffect.
import { useEffect } from "react";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import type { RootState } from "../store/store";
import type { SidebarView } from "../types";
import {
  sidebarHiddenSet,
  sidebarViewChanged,
  userRecentsPickerShown,
} from "../store/slices/uiPrefsSlice";
import {
  setPerformanceTraceWorkspaceRoot,
  startMainThreadStallMonitor,
} from "../lib/performanceTrace";
import { profileUiEventHandler } from "../lib/uiResponsivenessProfiler";

const SIDEBAR_TAB_SHORTCUTS: Record<string, SidebarView> = {
  "1": "tasks",
  "2": "project",
  "3": "diff",
  "4": "pi-sessions",
};

function isWebviewReloadShortcut(event: KeyboardEvent): boolean {
  const key = event.key.toLowerCase();
  if (key === "f5") return true;
  return key === "r" && (event.metaKey || event.ctrlKey) && !event.altKey;
}

export function useAppLifecycle() {
  const dispatch = useAppDispatch();
  const workspaceRoot = useAppSelector((s: RootState) => s.workspace.summary?.root ?? null);
  const sidebarView = useAppSelector((s: RootState) => s.uiPrefs.sidebarView);
  const sidebarHidden = useAppSelector((s: RootState) => s.uiPrefs.sidebarHidden);

  useEffect(() => {
    setPerformanceTraceWorkspaceRoot(workspaceRoot);
  }, [workspaceRoot]);

  useEffect(() => startMainThreadStallMonitor(), []);

  useEffect(() => {
    const handleInputEvent = (event: Event) => {
      const target = event.target;
      const tagName = target instanceof HTMLElement ? target.tagName.toLowerCase() : "unknown";
      const className =
        target instanceof HTMLElement && typeof target.className === "string"
          ? target.className.split(/\s+/).filter(Boolean).slice(0, 2).join(".")
          : "";
      profileUiEventHandler(
        "dom-event",
        `${event.type}:${tagName}${className ? `.${className}` : ""}`,
        () => undefined,
      );
    };
    window.addEventListener("beforeinput", handleInputEvent, { capture: true });
    window.addEventListener("input", handleInputEvent, { capture: true });
    return () => {
      window.removeEventListener("beforeinput", handleInputEvent, { capture: true });
      window.removeEventListener("input", handleInputEvent, { capture: true });
    };
  }, []);

  useEffect(() => {
    const blockDefaultContextMenu = (event: MouseEvent) => {
      if (event.defaultPrevented) return;
      event.preventDefault();
    };
    window.addEventListener("contextmenu", blockDefaultContextMenu);
    return () => window.removeEventListener("contextmenu", blockDefaultContextMenu);
  }, []);

  // T083/T135/T262 — global shortcuts (capture phase so they work with Pi input focused)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isWebviewReloadShortcut(e)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }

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

      if ((e.metaKey || e.ctrlKey) && e.key === "e" && !e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        dispatch(userRecentsPickerShown());
        return;
      }
    };
    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [dispatch, sidebarHidden, sidebarView]);
}
