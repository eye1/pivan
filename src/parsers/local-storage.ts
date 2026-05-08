import type { SidebarView } from "../types";
import { SIDEBAR_VIEW_STORAGE_KEY } from "../types";

// ---------------------------------------------------------------------------
// localStorage helpers
// ---------------------------------------------------------------------------

export function readStoredBoolean(key: string, fallback: boolean) {
  const value = localStorage.getItem(key);
  if (value === "true") return true;
  if (value === "false") return false;
  return fallback;
}

export function readStoredNumber(key: string, fallback: number) {
  const value = Number(localStorage.getItem(key));
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export function readStoredSidebarView(): SidebarView {
  const stored = localStorage.getItem(SIDEBAR_VIEW_STORAGE_KEY);
  return stored === "project" || stored === "tasks" || stored === "diff" ? stored : "tasks";
}

export function readStoredCockpitRailPanel(): "checklist" | "trace" | "review" {
  const stored = localStorage.getItem("repohub-gui.cockpit-rail-panel");
  if (stored === "trace" || stored === "review") return stored;
  return "checklist";
}
