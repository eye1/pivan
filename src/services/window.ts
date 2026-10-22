import { getCurrentWindow } from "@tauri-apps/api/window";

/** Read-only native fact; focus alone is deliberately not visibility. */
export async function isWindowDisplayed(): Promise<boolean> {
  const window = getCurrentWindow();
  const [visible, minimized] = await Promise.all([window.isVisible(), window.isMinimized()]);
  return visible && !minimized;
}

/** Native window mechanics; gesture admission remains in the shell. */
export function startWindowDragging(): Promise<void> {
  return getCurrentWindow().startDragging();
}
