import { useEffect } from "react";
import { bindPresentationActivityToRoot } from "../shared/rendering/presentationActivity";
import { installNativeEditMenu } from "./nativeEditMenu";
import { retireSchedulerWorkspace } from "../lib/schedulerObservations";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import type { RootState } from "../store/store";
import {
  classifyAppShortcut,
  copyableSelectionText,
  sidebarShortcutChanges,
} from "../app/appShortcutRules";
import { withPreservedDomSelection } from "../app/preserveDomSelection";
import {
  sidebarHiddenSet,
  sidebarViewChanged,
  userRecentsPickerShown,
} from "../store/slices/uiPrefsSlice";
import {
  setPerformanceTraceWorkspaceRoot,
  startMainThreadStallMonitor,
} from "../lib/performanceTrace";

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
  const editable = copyableSelectionText(getSelectedTextFromEditable(event.target));
  if (editable !== null) return editable;
  const selection = window.getSelection();
  const text = copyableSelectionText(selection?.toString());
  return selection && text !== null
    ? copyableSelectionText(text, selectionIntersectsTarget(selection, event.target))
    : null;
}

function copySelectedTextWithFallback(text: string): void {
  withPreservedDomSelection(() => {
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
    }
  });
}

async function copySelectedText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      return copySelectedTextWithFallback(text);
    }
  }

  copySelectedTextWithFallback(text);
}

export function useAppLifecycle() {
  const dispatch = useAppDispatch();
  const workspaceRoot = useAppSelector((s: RootState) => s.workspace.summary?.root ?? null);
  const sidebarView = useAppSelector((s: RootState) => s.uiPrefs.sidebarView);
  const aiSessionsSubtab = useAppSelector((s: RootState) => s.uiPrefs.aiSessionsSubtab);
  const sidebarHidden = useAppSelector((s: RootState) => s.uiPrefs.sidebarHidden);

  useEffect(bindPresentationActivityToRoot, []);

  useEffect(() => {
    setPerformanceTraceWorkspaceRoot(workspaceRoot);
    return () => {
      if (workspaceRoot) retireSchedulerWorkspace(workspaceRoot);
    };
  }, [workspaceRoot]);

  useEffect(() => startMainThreadStallMonitor(), []);
  useEffect(installNativeEditMenu, []);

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

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const shortcut = classifyAppShortcut(e);
      if (!shortcut) return;
      const text = shortcut.kind === "copy" ? getSelectedTextForShortcut(e) : null;
      if (shortcut.kind === "copy" && text === null) return;

      e.preventDefault();
      e.stopPropagation();
      if (text !== null) void copySelectedText(text);
      if (shortcut.kind === "sidebar") {
        const changes = sidebarShortcutChanges(shortcut.view, {
          sidebarView,
          sidebarHidden,
          aiSessionsSubtab,
        });
        if (changes.view !== undefined) dispatch(sidebarViewChanged(changes.view));
        if (changes.hidden !== undefined) dispatch(sidebarHiddenSet(changes.hidden));
      }
      if (shortcut.kind === "recents") dispatch(userRecentsPickerShown());
    };
    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [aiSessionsSubtab, dispatch, sidebarHidden, sidebarView]);
}
