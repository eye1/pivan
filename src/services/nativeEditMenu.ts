import { emit, listen, type UnlistenFn } from "@tauri-apps/api/event";

export type NativeEditMenuAction = "selectAll";
export type NativeEditMenuState = Record<NativeEditMenuAction, boolean>;

// A live editor owns selection. Retain a disposable callback, never a snapshot.
// Clipboard and history remain with their existing native/keyboard owners.
export interface NativeEditMenuTarget {
  isFocused(): boolean;
  availability(): NativeEditMenuState;
  execute(action: NativeEditMenuAction): void;
}
let editorTarget: NativeEditMenuTarget | null = null;
export function notifyNativeEditMenuTargetChanged(): void {
  window.dispatchEvent(new Event("native-edit-menu-target-changed"));
}
export function registerNativeEditMenuTarget(target: NativeEditMenuTarget): () => void {
  editorTarget = target;
  notifyNativeEditMenuTargetChanged();
  return () => {
    if (editorTarget === target) {
      editorTarget = null;
      notifyNativeEditMenuTargetChanged();
    }
  };
}
export function focusedNativeEditMenuTarget(): NativeEditMenuTarget | null {
  return editorTarget?.isFocused() ? editorTarget : null;
}
export function onNativeEditMenuAction(
  handler: (action: NativeEditMenuAction) => void,
): Promise<UnlistenFn> {
  return listen<unknown>("native-edit-menu-action", ({ payload }) => {
    if (payload === "selectAll") handler(payload);
  });
}
export function setNativeEditMenuState(state: NativeEditMenuState): Promise<void> {
  return emit("native-edit-menu-state", state);
}
