const recentlySaved = new Set<string>();
const savedTimers = new Map<string, ReturnType<typeof setTimeout>>();
const SAVED_GRACE_MS = 2000;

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

export function forgetFileSaved(path: string): void {
  recentlySaved.delete(path);
  const existing = savedTimers.get(path);
  if (existing) clearTimeout(existing);
  savedTimers.delete(path);
}

export function wasRecentlySaved(path: string): boolean {
  return recentlySaved.has(path);
}
