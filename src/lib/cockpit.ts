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

export function getAllTurnFiles(turn: CockpitTurn): CockpitTurnFile[] {
  return Object.values(turn.files).sort((left, right) => right.lastEditTs - left.lastEditTs);
}

export function getTurnFiles(turn: CockpitTurn): CockpitTurnFile[] {
  return getAllTurnFiles(turn).filter((file) => !isHarnessReviewPath(file.path));
}

export function getVisibleTurns(turns: CockpitTurn[]): CockpitTurn[] {
  return turns.filter((turn) => getTurnFiles(turn).some((file) => file.edits.length > 0));
}
