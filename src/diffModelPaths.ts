import { DIFF_EDIT_WINDOW_SIZE } from "./agentDiffWindow";

// ---------------------------------------------------------------------------
// Pure model-path generators for Monaco diff editors.
// Extracted from EditorArea.tsx so they don't live alongside React components.
// ---------------------------------------------------------------------------

// Kept as an alias for backward compat with tests that import from EditorArea
export const DIFF_WINDOW_SIZE = DIFF_EDIT_WINDOW_SIZE;

export function agentDiffKey(tabId: string, editIdx: number | "total"): string {
  return `${tabId}:${String(editIdx)}`;
}

export function agentDiffModelPaths(tabId: string, editIdx: number | "total") {
  const segment = `${tabId}/${String(editIdx)}`;
  return {
    originalModelPath: `agent-diff-original://${segment}`,
    modifiedModelPath: `agent-diff-modified://${segment}`,
  };
}

export function gitDiffKey(path: string): string {
  return `git-diff:${path}`;
}

export function gitDiffModelPaths(path: string) {
  return {
    originalModelPath: `git-diff-original://${path}`,
    modifiedModelPath: `git-diff-modified://${path}`,
  };
}
