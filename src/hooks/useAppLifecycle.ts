// Lifecycle effects for App.tsx — keyboard shortcuts, global event listeners.
// Extracted to satisfy the no-app-tsx-prop-relay rule: App.tsx must not call useEffect.
import { useEffect } from "react";
import { installNativeEditMenu } from "./nativeEditMenu";
import { retireSchedulerWorkspace } from "../lib/schedulerObservations";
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
  "1": "pi-sessions",
  "2": "project",
  "3": "diff",
  "4": "tasks",
};

function isWebviewReloadShortcut(event: KeyboardEvent): boolean {
  const key = event.key.toLowerCase();
  if (key === "f5") return true;
  return key === "r" && (event.metaKey || event.ctrlKey) && !event.altKey;
}

function selectionTextIsCopyable(text: string | null | undefined): text is string {
  return Boolean(text && text.trim().length > 0);
}

function getSelectedTextFromEditable(target: EventTarget | null): string | null {
  if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) {
    return null;
  }
  try {
    const start = target.selectionStart;
    const end = target.selectionEnd;
    if (start === null || end === null || end <= start) {
      return null;
    }
    return target.value.slice(start, end);
  } catch {
    return null;
  }
}

function selectionIntersectsTarget(selection: Selection, target: EventTarget | null): boolean {
  if (!(target instanceof Node)) {
    return true;
  }
  for (let index = 0; index < selection.rangeCount; index += 1) {
    const range = selection.getRangeAt(index);
    if (range.intersectsNode(target)) {
      return true;
    }
  }
  return false;
}

function getSelectedTextForShortcut(event: KeyboardEvent): string | null {
  const editableSelection = getSelectedTextFromEditable(event.target);
  if (selectionTextIsCopyable(editableSelection)) {
    return editableSelection;
  }

  const selection = window.getSelection();
  const selectedText = selection?.toString() ?? null;
  if (!selection || !selectionTextIsCopyable(selectedText)) {
    return null;
  }
  if (!selectionIntersectsTarget(selection, event.target)) {
    return null;
  }
  return selectedText;
}

function isSelectedTextCopyShortcut(event: KeyboardEvent): boolean {
  return event.key.toLowerCase() === "c" && event.metaKey && !event.ctrlKey && !event.altKey;
}

function copySelectedTextWithFallback(text: string): void {
  const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const selection = window.getSelection();
  const ranges = selection
    ? Array.from({ length: selection.rangeCount }, (_, index) =>
        selection.getRangeAt(index).cloneRange(),
      )
    : [];
  const editable =
    focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement ? focused : null;
  const start = editable?.selectionStart;
  const end = editable?.selectionEnd;
  const direction = editable?.selectionDirection;
  const textArea = document.createElement("textarea");
  textArea.value = text;
  textArea.setAttribute("readonly", "");
  textArea.style.position = "fixed";
  textArea.style.left = "-9999px";
  document.body.appendChild(textArea);
  try {
    textArea.select();
    document.execCommand("copy");
  } finally {
    textArea.remove();
    if (focused?.isConnected) {
      focused.focus({ preventScroll: true });
      if (editable && start != null && end != null)
        editable.setSelectionRange(start, end, direction ?? "none");
    }
    if (selection && ranges.every((range) => range.commonAncestorContainer.isConnected)) {
      selection.removeAllRanges();
      for (const range of ranges) selection.addRange(range);
    }
  }
}

async function copySelectedText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fall through to the hidden-textarea path when the webview denies async clipboard access.
    }
  }

  copySelectedTextWithFallback(text);
}

export function useAppLifecycle() {
  const dispatch = useAppDispatch();
  const workspaceRoot = useAppSelector((s: RootState) => s.workspace.summary?.root ?? null);
  const sidebarView = useAppSelector((s: RootState) => s.uiPrefs.sidebarView);
  const sidebarHidden = useAppSelector((s: RootState) => s.uiPrefs.sidebarHidden);

  useEffect(() => {
    setPerformanceTraceWorkspaceRoot(workspaceRoot);
    return () => {
      if (workspaceRoot) retireSchedulerWorkspace(workspaceRoot);
    };
  }, [workspaceRoot]);

  useEffect(() => startMainThreadStallMonitor(), []);
  useEffect(installNativeEditMenu, []);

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
    const handleDefaultContextMenu = (event: MouseEvent) => {
      if (event.defaultPrevented) return;
      event.preventDefault();
    };
    window.addEventListener("contextmenu", handleDefaultContextMenu);
    return () => {
      window.removeEventListener("contextmenu", handleDefaultContextMenu);
    };
  }, []);

  // T083/T135/T262 — global shortcuts (capture phase so they work with Pi input focused)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isWebviewReloadShortcut(e)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      if (isSelectedTextCopyShortcut(e)) {
        const selectedText = getSelectedTextForShortcut(e);
        if (selectionTextIsCopyable(selectedText)) {
          e.preventDefault();
          e.stopPropagation();
          void copySelectedText(selectedText);
          return;
        }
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
