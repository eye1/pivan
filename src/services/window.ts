import { getCurrentWindow } from "@tauri-apps/api/window";

export async function isWindowDisplayed(): Promise<boolean> {
  const window = getCurrentWindow();
  const [visible, minimized] = await Promise.all([window.isVisible(), window.isMinimized()]);
  return visible && !minimized;
}

export function startWindowDragging(): Promise<void> {
  return getCurrentWindow().startDragging();
}
