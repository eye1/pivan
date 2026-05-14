// Terminal helpers

// New embedded terminals always open in the workspace root.
export function resolveTerminalCwd(workspaceRoot: string | null) {
  return workspaceRoot;
}

export function formatTerminalSessionLabel(sessionId: number) {
  return `Session ${sessionId}`;
}
