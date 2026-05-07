// ---------------------------------------------------------------------------
// agentDiffWindow — shared diff-edit-window pagination helpers
//
// Both CockpitDiffPane (inline cockpit diffs) and AgentDiffViewer (standalone
// agent diff tabs in EditorArea) implement the same sliding edit-window model.
// These pure helpers centralise the shared constants and computations.
// ---------------------------------------------------------------------------

/** Number of edit tabs visible at one time in the edit-window strip. */
export const DIFF_EDIT_WINDOW_SIZE = 5;

/** Compute a window slice over an edit array. */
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

/** Default initial windowStart: show the most recent edits. */
export function initialWindowStart(editCount: number): number {
  return Math.max(0, editCount - DIFF_EDIT_WINDOW_SIZE);
}
