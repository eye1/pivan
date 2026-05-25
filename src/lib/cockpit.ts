import type { CockpitTurn, CockpitTurnFile } from "../types";

// ── agentDiffWindow — shared diff-edit-window pagination helpers ──

/** Number of edit tabs visible at one time in the edit-window strip. */
export const DIFF_EDIT_WINDOW_SIZE = 5;

export function computeEditWindow<T>(
  edits: T[],
  windowStart: number,
): { visibleEdits: T[]; windowEnd: number; olderCount: number; newerCount: number } {
  const windowEnd = Math.min(windowStart + DIFF_EDIT_WINDOW_SIZE, edits.length);
  return {
    visibleEdits: edits.slice(windowStart, windowEnd),
    windowEnd,
    olderCount: windowStart,
    newerCount: edits.length - windowEnd,
  };
}

export function initialWindowStart(editCount: number): number {
  return Math.max(0, editCount - DIFF_EDIT_WINDOW_SIZE);
}

// ── cockpitDiffModel — cockpit diff model key + path helpers ──

export function cockpitDiffKey(
  turnId: string,
  editIdx: number | "total",
  path: string,
  version?: string,
): string {
  return `${turnId}:${String(editIdx)}:${version ?? "v0"}:${path}`;
}

export function cockpitDiffModelPaths(
  turnId: string,
  editIdx: number | "total",
  path: string,
  version?: string,
) {
  const segment = `${turnId}/${String(editIdx)}/${version ?? "v0"}/${path}`;
  return {
    originalModelPath: `cockpit-original://${segment}`,
    modifiedModelPath: `cockpit-modified://${segment}`,
  };
}

// ── cockpitTurnHelpers — harness-path filtering and turn file helpers ──

/** @public used internally by getCockpitDiffFiles */
export function isHarnessReviewPath(path: string): boolean {
  return (
    /\/epics\//.test(path) ||
    /\/audits\//.test(path) ||
    /\/reports\//.test(path) ||
    /\/(CLAUDE|README|SETUP|MEMORY|repos)\.md$/.test(path) ||
    /\/(INDEX|epic|checklist|plan|trace)\.md$/.test(path)
  );
}

export function getTurnFiles(turn: CockpitTurn): CockpitTurnFile[] {
  return Object.values(turn.files)
    .filter((file) => !isHarnessReviewPath(file.path))
    .sort((left, right) => right.lastEditTs - left.lastEditTs);
}

export function getVisibleTurns(turns: CockpitTurn[]): CockpitTurn[] {
  return turns.filter((turn) => getTurnFiles(turn).some((file) => file.edits.length > 0));
}

// ── diffModelPaths — model-path generators for Monaco diff editors ──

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
