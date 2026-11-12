export function relativeTime(ts: number): string {
  const secs = Math.floor((Date.now() - ts) / 1000);
  if (secs < 5) return "just now";
  if (secs < 60) return `${secs}s ago`;
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  return `${Math.floor(mins / 60)}h ago`;
}

export function workspaceRelativePath(path: string, root: string | null): string {
  if (root && path.startsWith(root + "/")) return path.slice(root.length + 1);
  return path;
}

/** Don't make a known absolute file look identical to an unbound relative read. */
export function unambiguousWorkspaceRelativePath(
  path: string,
  root: string | null,
  paths: ReadonlySet<string>,
): string {
  const relative = workspaceRelativePath(path, root);
  return relative !== path && paths.has(relative) ? path : relative;
}
