/**
 * Recently-saved guard: when the editor autosaves a file, the Rust file
 * watcher detects it and wants to reload git status + refresh the directory.
 * But nothing has meaningfully changed — the content on disk matches the
 * editor, and the file was already tracked by git.
 *
 * Track paths before the editor writes them so watcher events that arrive
 * immediately after the filesystem write cannot beat the suppression marker.
 */

const recentlySaved = new Set<string>();
const savedTimers = new Map<string, ReturnType<typeof setTimeout>>();
const SAVED_GRACE_MS = 2000;

/** Call from saveTabContent before writing the file to avoid watcher races. */
export function noteFileSaved(path: string): void {
  recentlySaved.add(path);
  const existing = savedTimers.get(path);
  if (existing) clearTimeout(existing);
  savedTimers.set(
    path,
    setTimeout(() => {
      recentlySaved.delete(path);
      savedTimers.delete(path);
    }, SAVED_GRACE_MS),
  );
}

/** Clear a pre-write marker when the save fails before touching disk. */
export function forgetFileSaved(path: string): void {
  recentlySaved.delete(path);
  const existing = savedTimers.get(path);
  if (existing) clearTimeout(existing);
  savedTimers.delete(path);
}

/** True if the given path was saved within the grace window. */
export function wasRecentlySaved(path: string): boolean {
  return recentlySaved.has(path);
}
