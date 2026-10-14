import {
  focusedNativeEditMenuTarget,
  onNativeEditMenuAction,
  setNativeEditMenuState,
  type NativeEditMenuAction,
  type NativeEditMenuState,
  type NativeEditMenuTarget,
} from "../services/nativeEditMenu";

const UNAVAILABLE: NativeEditMenuState = { selectAll: false, undo: false, redo: false };

function currentTarget(): NativeEditMenuTarget | null {
  const editor = focusedNativeEditMenuTarget();
  if (editor) return editor;
  const active = document.activeElement;
  // An unregistered/unmounted Monaco input must never masquerade as a field.
  if (active?.closest(".monaco-editor")) return null;
  if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
    if (active.disabled || active.selectionStart === null) return null;
    return {
      isFocused: () => active.isConnected && document.activeElement === active,
      // History is never offered as a native row: only existing standard keys
      // delegate to browser history, whose window-wide semantics are preserved.
      availability: () => ({
        selectAll: true,
        undo: !active.readOnly && (document.queryCommandEnabled?.("undo") ?? false),
        redo: !active.readOnly && (document.queryCommandEnabled?.("redo") ?? false),
      }),
      execute: (action) => {
        if (action === "selectAll") active.select();
        else if (!active.readOnly) document.execCommand(action);
      },
    };
  }

  const selection = window.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return null;
  const node = selection.getRangeAt(0).commonAncestorContainer;
  const element = node instanceof Element ? node : node.parentElement;
  const surface = element?.closest("[role='dialog'], dialog, .markdown-preview");
  if (!surface || !surface.isConnected) return null;
  if (active !== document.body && active !== document.documentElement && !surface.contains(active))
    return null;
  return {
    isFocused: () => surface.isConnected,
    availability: () => ({ selectAll: true, undo: false, redo: false }),
    execute: (action) => {
      if (action !== "selectAll") return;
      const range = document.createRange();
      range.selectNodeContents(surface);
      selection.removeAllRanges();
      selection.addRange(range);
    },
  };
}

/** Installed once by the existing app lifetime; native clicks resolve live focus. */
export function installNativeEditMenu(): () => void {
  let disposed = false;
  let unlisten: (() => void) | undefined;
  let latest = UNAVAILABLE;
  let published = "";
  let publishing = false;
  const publish = async () => {
    if (publishing) return;
    publishing = true;
    try {
      while (published !== JSON.stringify(latest)) {
        const state = latest;
        const signature = JSON.stringify(state);
        await setNativeEditMenuState(state);
        published = signature;
      }
    } catch (error) {
      console.warn("Native Edit menu availability unavailable", error);
    } finally {
      publishing = false;
    }
  };
  const refresh = () => {
    // Defer until the current input/Monaco handler has settled focus/selection.
    queueMicrotask(() => {
      latest = disposed ? UNAVAILABLE : (currentTarget()?.availability() ?? UNAVAILABLE);
      void publish();
    });
  };
  const execute = (action: NativeEditMenuAction) => {
    if (disposed) return;
    const target = currentTarget();
    if (target?.availability()[action] && target.isFocused()) target.execute(action);
    refresh();
  };
  void onNativeEditMenuAction(execute)
    .then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    })
    .catch((error) => console.warn("Native Edit menu listener unavailable", error));
  const events = ["focusin", "focusout", "selectionchange", "input", "keyup"];
  for (const event of events) document.addEventListener(event, refresh);
  window.addEventListener("native-edit-menu-target-changed", refresh);
  refresh();
  return () => {
    disposed = true;
    unlisten?.();
    for (const event of events) document.removeEventListener(event, refresh);
    window.removeEventListener("native-edit-menu-target-changed", refresh);
    latest = UNAVAILABLE;
    void publish();
  };
}
