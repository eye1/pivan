export function formatCommand(command: string[]) {
  return command.map((part) => (part.includes(" ") ? JSON.stringify(part) : part)).join(" ");
}

export function lastPathSegment(path: string | null | undefined) {
  const parts = (path ?? "").split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] || "pivan-workspace";
}

export function joinPath(parent: string, child: string) {
  return `${parent.replace(/[\\/]+$/, "")}/${child}`;
}

export function repositoryNameFromRemote(remote: string) {
  const value = remote.trim();
  if (!value || /\s|[?#]/.test(value)) return null;
  let path: string;
  if (value.startsWith("https://") || value.startsWith("ssh://")) {
    try {
      const url = new URL(value);
      if (!url.hostname || (url.protocol === "https:" && (url.username || url.password))) {
        return null;
      }
      path = url.pathname;
    } catch {
      return null;
    }
  } else {
    const match = value.match(/^[^@:\s]+@[^:\s]+:(.+)$/);
    if (!match) return null;
    path = match[1];
  }
  const segment =
    path
      .replace(/\/+$/, "")
      .split("/")
      .pop()
      ?.replace(/\.git$/, "") ?? "";
  const safe = segment.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[.-]+|[.-]+$/g, "");
  return safe && safe !== ".." ? safe : null;
}

export function parentPath(path: string) {
  return path.replace(/[\\/]+$/, "").replace(/[\\/][^\\/]+$/, "");
}

export function cloneTargetForDestination(
  parent: string,
  remote: string,
  recommendedPath?: string,
) {
  return joinPath(parent, repositoryNameFromRemote(remote) ?? lastPathSegment(recommendedPath));
}

export function cloneTargetForRemoteEdit(
  remote: string,
  target: string,
  recommendedPath: string | undefined,
  targetTouched: boolean,
) {
  if (targetTouched) return null;
  const name = repositoryNameFromRemote(remote);
  const base = parentPath(target || recommendedPath || "");
  return name && base ? joinPath(base, name) : null;
}
