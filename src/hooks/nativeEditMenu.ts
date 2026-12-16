import {
  focusedNativeEditMenuTarget,
  onNativeEditMenuAction,
  setNativeEditMenuState,
  type NativeEditMenuAction,
  type NativeEditMenuTarget,
} from "../services/nativeEditMenu";
import {
  selectAllRoute,
  type EditMenuFocus,
  type EditMenuSelection,
} from "../app/nativeEditMenuRules";
import {
  createNativeEditMenuPublisher,
  EDIT_MENU_UNAVAILABLE,
} from "../app/nativeEditMenuPublisher";

function readSelectionSurface(active: Element | null) {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return null;
  const node = selection.getRangeAt(0).commonAncestorContainer;
  const element = node instanceof Element ? node : node.parentElement;
  const surface = element?.closest("[role='dialog'], dialog, .markdown-preview") ?? null;
  const facts: EditMenuSelection = {
    collapsed: selection.isCollapsed,
    connectedSurface: surface?.isConnected ?? false,
    focus:
      active === document.body || active === document.documentElement
        ? "document"
        : surface?.contains(active)
          ? "inside"
          : "outside",
  };
  return { selection, surface, facts };
}

function currentTarget(): NativeEditMenuTarget | null {
  const editor = focusedNativeEditMenuTarget();
  const active = editor ? null : document.activeElement;
  const field =
    active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement ? active : null;
  const focus: EditMenuFocus = active?.closest(".monaco-editor")
    ? { kind: "monaco" }
    : field
      ? {
          kind: "field",
          disabled: field.disabled,
          hasSelectionApi: !field.disabled && field.selectionStart !== null,
        }
      : { kind: "other" };
  const snapshot = !editor && focus.kind === "other" ? readSelectionSurface(active) : null;
  const route = selectAllRoute(editor !== null, focus, snapshot?.facts ?? null);
  if (route === "editor") return editor;
  if (route === "field" && field) {
    return {
      isFocused: () => field.isConnected && document.activeElement === field,
      availability: () => ({ selectAll: true }),
      execute: () => field.select(),
    };
  }
  if (route === "surface" && snapshot?.surface) {
    const { surface, selection } = snapshot;
    return {
      isFocused: () => surface.isConnected,
      availability: () => ({ selectAll: true }),
      execute: (action) => {
        if (action !== "selectAll") return;
        const range = document.createRange();
        range.selectNodeContents(surface);
        selection.removeAllRanges();
        selection.addRange(range);
      },
    };
  }
  return null;
}

export function installNativeEditMenu(): () => void {
  let disposed = false;
  let unlisten: (() => void) | undefined;
  const publish = createNativeEditMenuPublisher(setNativeEditMenuState, (error) =>
    console.warn("Native Edit menu availability unavailable", error),
  );
  const refresh = () => {
    queueMicrotask(() => {
      publish(
        disposed
          ? EDIT_MENU_UNAVAILABLE
          : (currentTarget()?.availability() ?? EDIT_MENU_UNAVAILABLE),
      );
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
    publish(EDIT_MENU_UNAVAILABLE);
  };
}
