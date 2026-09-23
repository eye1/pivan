import type { EditRecord } from "./cockpitFacts";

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

export function canShowAllEdits(edits: EditRecord[]): boolean {
  if (edits.length <= 1) return false;
  if (edits.some((edit) => edit.source === "pi-rpc-tool-result-diff")) return false;
  for (let index = 1; index < edits.length; index += 1) {
    if ((edits[index - 1]?.after ?? "") !== (edits[index]?.before ?? "")) return false;
  }
  return true;
}
