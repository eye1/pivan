import { useEffect, useRef, useState } from "react";
import { computeEditWindow, DIFF_EDIT_WINDOW_SIZE } from "../lib/cockpit";
import type { EditRecord } from "../types";

/**
 * Shared edit-window hook for both CockpitDiffPane (internal state) and
 * AgentDiffViewer (external state via tab props).
 *
 * Internal mode (no external state): manages selectedEditIdx + windowStart
 * locally, auto-resets to newest edits when the edit list changes.
 *
 * External mode: derives visibleEdits / original / modified from externally-
 * managed selectedEditIdx + windowStart (AgentDiffTab fields).
 */
export function useEditWindow(
  edits: EditRecord[],
  externalSelectedIdx?: number | "total",
  externalWindowStart?: number,
  options: { allowTotal?: boolean } = {},
) {
  const isExternal = externalSelectedIdx !== undefined && externalWindowStart !== undefined;
  const allowTotal = options.allowTotal ?? true;

  const [internalSelectedIdx, setInternalSelectedIdx] = useState<number | "total">(0);
  const [internalWindowStart, setInternalWindowStart] = useState(0);
  const prevEditKeyRef = useRef<string>("");

  // Internal mode: reset when edit list identity changes
  useEffect(() => {
    if (isExternal) return;
    const key = `${edits.length}`;
    if (key === prevEditKeyRef.current) return;
    prevEditKeyRef.current = key;
    setInternalSelectedIdx(
      allowTotal && edits.length > 1 ? "total" : Math.max(0, edits.length - 1),
    );
    setInternalWindowStart(Math.max(0, edits.length - DIFF_EDIT_WINDOW_SIZE));
  }, [allowTotal, edits.length, isExternal]);

  const selectedEditIdx = isExternal ? externalSelectedIdx! : internalSelectedIdx;
  const effectiveSelectedEditIdx =
    !allowTotal && selectedEditIdx === "total" ? edits.length - 1 : selectedEditIdx;
  const windowStart = isExternal ? externalWindowStart! : internalWindowStart;

  const { visibleEdits, olderCount, newerCount } = computeEditWindow(edits, windowStart);

  const original =
    effectiveSelectedEditIdx === "total"
      ? (edits[0]?.before ?? "")
      : (edits[effectiveSelectedEditIdx as number]?.before ?? "");
  const modified =
    effectiveSelectedEditIdx === "total"
      ? (edits[edits.length - 1]?.after ?? "")
      : (edits[effectiveSelectedEditIdx as number]?.after ?? "");

  if (isExternal) {
    return { visibleEdits, olderCount, newerCount, original, modified };
  }

  return {
    visibleEdits,
    olderCount,
    newerCount,
    original,
    modified,
    selectedEditIdx: internalSelectedIdx,
    setSelectedEditIdx: setInternalSelectedIdx,
    windowStart: internalWindowStart,
    setWindowStart: setInternalWindowStart,
  };
}
