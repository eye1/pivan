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

export function formatTurnClock(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function formatRhTaskCommand(epicId: string, taskId: string): string {
  const epicNumber = Number(epicId.replace(/^E0*/, ""));
  const taskNumber = Number(taskId.replace(/^T0*/, ""));

  if (
    Number.isFinite(epicNumber) &&
    epicNumber > 0 &&
    Number.isFinite(taskNumber) &&
    taskNumber > 0
  ) {
    return `/rh-task ${taskNumber} in epic ${epicNumber}`;
  }

  return `/rh-task ${epicId}/${taskId}`;
}
