import { getCurrentWindow } from "@tauri-apps/api/window";

/** Native window mechanics; gesture admission remains in the shell. */
export function startWindowDragging(): Promise<void> {
  return getCurrentWindow().startDragging();
}
