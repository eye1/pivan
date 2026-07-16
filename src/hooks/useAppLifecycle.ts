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

const SELECTED_TEXT_CONTEXT_MENU_EVENT = "pivan:selected-text-context-menu";

export type SelectedTextContextMenuEventDetail = {
  text: string;
  x: number;
  y: number;
};

let activeSelectedTextContextMenu: { root: HTMLDivElement; cleanup: () => void } | null = null;

export function dispatchSelectedTextContextMenu(detail: SelectedTextContextMenuEventDetail) {
  window.dispatchEvent(new CustomEvent(SELECTED_TEXT_CONTEXT_MENU_EVENT, { detail }));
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

function pointFallsInsideSelection(
  selection: Selection,
  clientX: number,
  clientY: number,
): boolean {
  for (let index = 0; index < selection.rangeCount; index += 1) {
    const range = selection.getRangeAt(index);
    const rects =
      typeof range.getClientRects === "function" ? Array.from(range.getClientRects()) : [];
    const candidates =
      rects.length > 0 && typeof range.getBoundingClientRect === "function"
        ? rects
        : typeof range.getBoundingClientRect === "function"
          ? [range.getBoundingClientRect()]
          : [];
    for (const rect of candidates) {
      if (rect.width === 0 && rect.height === 0) {
        continue;
      }
      const padding = 3;
      if (
        clientX >= rect.left - padding &&
        clientX <= rect.right + padding &&
        clientY >= rect.top - padding &&
        clientY <= rect.bottom + padding
      ) {
        return true;
      }
    }
  }
  return false;
}

function getSelectedTextForContextMenu(event: MouseEvent): string | null {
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
  if (!pointFallsInsideSelection(selection, event.clientX, event.clientY)) {
    return selection.rangeCount > 0 ? selectedText : null;
  }
  return selectedText;
}

async function copySelectedText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }

  const textArea = document.createElement("textarea");
  textArea.value = text;
  textArea.setAttribute("readonly", "");
  textArea.style.position = "fixed";
  textArea.style.left = "-9999px";
  document.body.appendChild(textArea);
  textArea.select();
  document.execCommand("copy");
  textArea.remove();
}

function closeSelectedTextContextMenu() {
  if (!activeSelectedTextContextMenu) {
    return;
  }
  const { root, cleanup } = activeSelectedTextContextMenu;
  activeSelectedTextContextMenu = null;
  cleanup();
  root.remove();
}

function showSelectedTextContextMenu(detail: SelectedTextContextMenuEventDetail) {
  if (!selectionTextIsCopyable(detail.text)) {
    closeSelectedTextContextMenu();
    return;
  }

  closeSelectedTextContextMenu();

  const root = document.createElement("div");
  root.className = "project-context-menu selected-text-context-menu";
  root.dataset.testid = "selected-text-context-menu";
  root.style.left = `${Math.max(0, detail.x)}px`;
  root.style.top = `${Math.max(0, detail.y)}px`;
  root.setAttribute("role", "menu");

  const copyButton = document.createElement("button");
  copyButton.type = "button";
  copyButton.className = "project-context-menu-item";
  copyButton.textContent = "Copy";
  copyButton.setAttribute("role", "menuitem");
  copyButton.addEventListener("mousedown", (event) => event.preventDefault());
  copyButton.addEventListener("click", () => {
    void copySelectedText(detail.text).finally(() => closeSelectedTextContextMenu());
  });
  root.appendChild(copyButton);
  document.body.appendChild(root);

  const closeOnPointer = (event: MouseEvent) => {
    if (event.target instanceof Node && root.contains(event.target)) {
      return;
    }
    closeSelectedTextContextMenu();
  };
  const closeOnKey = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      closeSelectedTextContextMenu();
    }
  };
  const cleanup = () => {
    window.removeEventListener("click", closeOnPointer, { capture: true });
    window.removeEventListener("contextmenu", closeOnPointer, { capture: true });
    window.removeEventListener("keydown", closeOnKey, { capture: true });
  };
  activeSelectedTextContextMenu = { root, cleanup };
  window.addEventListener("click", closeOnPointer, { capture: true });
  window.addEventListener("contextmenu", closeOnPointer, { capture: true });
  window.addEventListener("keydown", closeOnKey, { capture: true });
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
    const handleDefaultContextMenu = (event: MouseEvent) => {
      if (event.defaultPrevented) return;
      event.preventDefault();

      const selectedText = getSelectedTextForContextMenu(event);
      if (selectionTextIsCopyable(selectedText)) {
        showSelectedTextContextMenu({ text: selectedText, x: event.clientX, y: event.clientY });
      } else {
        closeSelectedTextContextMenu();
      }
    };
    const handleSelectedTextContextMenu = (event: Event) => {
      const detail = (event as CustomEvent<SelectedTextContextMenuEventDetail>).detail;
      showSelectedTextContextMenu(detail);
    };
    window.addEventListener("contextmenu", handleDefaultContextMenu);
    window.addEventListener(SELECTED_TEXT_CONTEXT_MENU_EVENT, handleSelectedTextContextMenu);
    return () => {
      window.removeEventListener("contextmenu", handleDefaultContextMenu);
      window.removeEventListener(SELECTED_TEXT_CONTEXT_MENU_EVENT, handleSelectedTextContextMenu);
      closeSelectedTextContextMenu();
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
