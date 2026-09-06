import { useState } from "react";
import { computeEditWindow, DIFF_EDIT_WINDOW_SIZE } from "../lib/cockpit";
import type { EditRecord } from "../types";

/**
 * Shared edit-window hook for both CockpitDiffPane (internal state) and
 * AgentDiffViewer (external state via tab props).
 *
 * Internal mode (no external state): manages selectedEditIdx + windowStart
 * locally. New records follow the newest comparison only while already at
 * newest/All edits; explicitly browsed edits and paging remain stable.
 *
 * External mode: derives visibleEdits / original / modified from externally-
 * managed selectedEditIdx + windowStart (AgentDiffTab fields).
 */
export function useEditWindow(
  edits: EditRecord[],
  externalSelectedIdx?: number | "total",
  externalWindowStart?: number,
  options: { allowTotal?: boolean; identity?: string } = {},
) {
  const isExternal = externalSelectedIdx !== undefined && externalWindowStart !== undefined;
  const allowTotal = options.allowTotal ?? true;

  const newestIndex = allowTotal && edits.length > 1 ? "total" : Math.max(0, edits.length - 1);
  const newestWindow = Math.max(0, edits.length - DIFF_EDIT_WINDOW_SIZE);
  const [internalSelectedIdx, setInternalSelectedIdx] = useState<number | "total">(newestIndex);
  const [internalWindowStart, setInternalWindowStart] = useState(newestWindow);
  const [previous, setPrevious] = useState({
    count: edits.length,
    identity: options.identity,
    allowTotal,
  });

  // Reconcile before committing children, never briefly paint a previous file's
  // edit or reset a browsed comparison merely because a fresh array arrived.
  if (
    !isExternal &&
    (previous.count !== edits.length ||
      previous.identity !== options.identity ||
      previous.allowTotal !== allowTotal)
  ) {
    const identityChanged = previous.identity !== options.identity;
    const wasNewest = internalSelectedIdx === "total" || internalSelectedIdx >= previous.count - 1;
    const selectionInvalid =
      typeof internalSelectedIdx === "number" && internalSelectedIdx >= edits.length;
    if (identityChanged || wasNewest || selectionInvalid) setInternalSelectedIdx(newestIndex);
    if (
      identityChanged ||
      internalWindowStart >= Math.max(0, previous.count - DIFF_EDIT_WINDOW_SIZE)
    ) {
      setInternalWindowStart(newestWindow);
    } else if (internalWindowStart > newestWindow) {
      setInternalWindowStart(newestWindow);
    }
    setPrevious({ count: edits.length, identity: options.identity, allowTotal });
  }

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
