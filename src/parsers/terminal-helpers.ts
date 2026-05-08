// ---------------------------------------------------------------------------
// Terminal helpers
// ---------------------------------------------------------------------------

// When a task is selected, default the new terminal to the task directory
// so commands like `/rh-task` resolve relative to the right context.
import { dirnamePath } from "./path-helpers";

export function resolveTerminalCwd(
  workspaceRoot: string | null,
  _activeFilePath: string | null,
  selectedTaskPath: string | null,
) {
  if (selectedTaskPath) {
    return dirnamePath(selectedTaskPath);
  }
  return workspaceRoot;
}

export function formatTerminalSessionLabel(sessionId: number) {
  return `Session ${sessionId}`;
}
