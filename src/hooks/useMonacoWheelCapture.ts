import { useCallback } from "react";
import type { editor } from "monaco-editor";

/**
 * Shared read-only Monaco wheel/escape behavior.
 *
 * Attaches wheel capture (click inside editor to start, Esc or outside click to release),
 * keyboard Escape blur, and cleanup on editor dispose.
 *
 * Used by write preview (ActivityFeed) and write tool-result (PiActivityEntry)
 * to avoid duplicating the same onMount logic.
 */
function attachReadOnlyMonacoCapture(
  editor: editor.IStandaloneCodeEditor,
  domNode: HTMLElement,
): () => void {
  let wheelCaptureActive = false;

  const onWheel = (e: WheelEvent) => {
    if (!wheelCaptureActive) {
      // Keep the outer activity/feed scroller in charge until the user clicks
      // inside Monaco. Do not preventDefault: browser/default scrolling should
      // continue on the nearest scrollable ancestor.
      e.stopImmediatePropagation();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const target = editor.getScrollTop() + e.deltaY;
    editor.setScrollTop(target);
  };

  const onMouseDown = () => {
    wheelCaptureActive = true;
    editor.focus();
  };

  const onDocumentMouseDown = (e: MouseEvent) => {
    if (e.target instanceof Node && !domNode.contains(e.target)) {
      wheelCaptureActive = false;
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape" && wheelCaptureActive) {
      wheelCaptureActive = false;
      (domNode.querySelector("textarea") as HTMLElement | null)?.blur();
    }
  };

  domNode.addEventListener("wheel", onWheel, { passive: false, capture: true });
  domNode.addEventListener("mousedown", onMouseDown);
  domNode.addEventListener("keydown", onKeyDown);
  document.addEventListener("mousedown", onDocumentMouseDown, true);

  return () => {
    domNode.removeEventListener("wheel", onWheel, true);
    domNode.removeEventListener("mousedown", onMouseDown);
    domNode.removeEventListener("keydown", onKeyDown);
    document.removeEventListener("mousedown", onDocumentMouseDown, true);
  };
}

function attachReadOnlyDiffMonacoCapture(
  diffEditor: editor.IStandaloneDiffEditor,
  domNode: HTMLElement,
): () => void {
  const originalEditor = diffEditor.getOriginalEditor();
  const modifiedEditor = diffEditor.getModifiedEditor();
  let wheelCaptureActive = false;

  const setWheelCaptureActive = (active: boolean) => {
    wheelCaptureActive = active;
    if (active) {
      modifiedEditor.focus();
    }
  };

  const setSharedScrollTop = (top: number) => {
    originalEditor.setScrollTop(top);
    modifiedEditor.setScrollTop(top);
  };

  const onWheel = (e: WheelEvent) => {
    if (!wheelCaptureActive) {
      // Keep the outer activity/feed scroller in charge until the user clicks
      // inside Monaco. Do not preventDefault: browser/default scrolling should
      // continue on the nearest scrollable ancestor.
      e.stopImmediatePropagation();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    setSharedScrollTop(modifiedEditor.getScrollTop() + e.deltaY);
  };

  const onMouseDown = () => {
    setWheelCaptureActive(true);
  };

  const onDocumentMouseDown = (e: MouseEvent) => {
    if (e.target instanceof Node && !domNode.contains(e.target)) {
      setWheelCaptureActive(false);
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape" && wheelCaptureActive) {
      setWheelCaptureActive(false);
      (domNode.querySelector("textarea") as HTMLElement | null)?.blur();
    }
  };

  domNode.addEventListener("wheel", onWheel, { passive: false, capture: true });
  domNode.addEventListener("mousedown", onMouseDown);
  domNode.addEventListener("keydown", onKeyDown);
  document.addEventListener("mousedown", onDocumentMouseDown, true);

  return () => {
    domNode.removeEventListener("wheel", onWheel, true);
    domNode.removeEventListener("mousedown", onMouseDown);
    domNode.removeEventListener("keydown", onKeyDown);
    document.removeEventListener("mousedown", onDocumentMouseDown, true);
  };
}

/**
 * Hook wrapper around attachReadOnlyMonacoCapture for use in component onMount callbacks.
 * Returns a callback suitable for Monaco Editor's `onMount` prop.
 */
export function useMonacoWheelCapture() {
  return useCallback((editor: editor.IStandaloneCodeEditor) => {
    const domNode = editor.getDomNode();
    if (!domNode) return;
    const cleanup = attachReadOnlyMonacoCapture(editor, domNode as HTMLElement);
    editor.onDidDispose(cleanup);
  }, []);
}

/** Returns a callback suitable for Monaco DiffEditor's `onMount` prop. */
export function useMonacoDiffWheelCapture() {
  return useCallback((diffEditor: editor.IStandaloneDiffEditor) => {
    const domNode = diffEditor.getContainerDomNode();
    if (!domNode) return;
    const cleanup = attachReadOnlyDiffMonacoCapture(diffEditor, domNode as HTMLElement);
    diffEditor.onDidDispose(cleanup);
  }, []);
}
