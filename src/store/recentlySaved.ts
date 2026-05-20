/**
 * Recently-saved guard: when the editor autosaves a file, the Rust file
 * watcher detects it and wants to reload git status + refresh the directory.
 * But nothing has meaningfully changed — the content on disk matches the
 * editor, and the file was already tracked by git.
 *
 * Track paths that were just saved and let the listener suppress downstream
 * refreshes for a short grace window.
 */

const recentlySaved = new Set<string>();
const SAVED_GRACE_MS = 2000;
/** Call from saveTabContent after a successful disk write. */
export function noteFileSaved(path: string): void {
  recentlySaved.add(path);
  setTimeout(() => recentlySaved.delete(path), SAVED_GRACE_MS);
}

/** True if the given path was saved within the grace window. */
export function wasRecentlySaved(path: string): boolean {
  return recentlySaved.has(path);
}
