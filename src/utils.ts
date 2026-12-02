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
