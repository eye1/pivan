import type { SidebarView } from "../types";

type ShortcutKeys = Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">;
type AppShortcut = { kind: "reload" | "copy" | "recents" } | { kind: "sidebar"; view: SidebarView };

const sidebarShortcuts = new Map<string, SidebarView>([
  ["1", "pi-sessions"],
  ["2", "project"],
  ["3", "diff"],
  ["4", "tasks"],
]);

export function classifyAppShortcut(event: ShortcutKeys): AppShortcut | null {
  const key = event.key.toLowerCase();
  if (key === "f5" || (key === "r" && (event.metaKey || event.ctrlKey) && !event.altKey))
    return { kind: "reload" };
  if (key === "c" && event.metaKey && !event.ctrlKey && !event.altKey) return { kind: "copy" };
  if (event.key === "e" && (event.metaKey || event.ctrlKey) && !event.shiftKey)
    return { kind: "recents" };
  if (event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
    const view = sidebarShortcuts.get(event.key);
    if (view) return { kind: "sidebar", view };
  }
  return null;
}

type SidebarState = {
  sidebarView: SidebarView;
  sidebarHidden: boolean;
  aiSessionsSubtab: "open" | "pinned";
};

export function sidebarShortcutChanges(
  target: SidebarView,
  state: SidebarState,
): {
  view?: SidebarView;
  hidden?: boolean;
} {
  const resetPinned = target === "pi-sessions" && state.aiSessionsSubtab === "pinned";
  const switchView = target !== state.sidebarView || resetPinned;
  if (state.sidebarHidden) return switchView ? { view: target, hidden: false } : { hidden: false };
  return switchView ? { view: target } : { hidden: true };
}

export function copyableSelectionText(
  text: string | null | undefined,
  intersectsTarget = true,
): string | null {
  return intersectsTarget && text?.trim() ? text : null;
}
