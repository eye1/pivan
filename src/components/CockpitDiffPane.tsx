import { useMemo } from "react";
import type { CockpitDiffSelection, CockpitTurn, EditRecord } from "../types";
import { formatTurnClock, relativeTime, workspaceRelativePath } from "../utils";
import { EmptyState } from "../sharedComponents";
import { DIFF_EDIT_WINDOW_SIZE } from "../lib/cockpit";
import { useEditWindow } from "../hooks/useEditWindow";
import { ReadOnlyDiffViewer } from "./ReadOnlyDiffViewer";

// CockpitDiffPane

export function CockpitDiffPane({
  selection,
  turns,
  followLatest = true,
  onFollowLatestChange,
  workspaceRoot = null,
}: {
  selection: CockpitDiffSelection | null;
  turns: CockpitTurn[];
  followLatest?: boolean;
  onFollowLatestChange?: (enabled: boolean) => void;
  workspaceRoot?: string | null;
}) {
  const selectedFile = useMemo(() => {
    if (!selection) return null;
    const turn = turns.find((candidate) => candidate.turnId === selection.turnId);
    const file = turn?.files[selection.path];
    return turn && file ? { turn, file } : null;
  }, [selection, turns]);
  const edits = selectedFile?.file.edits ?? [];
  const canShowTotalDiff = !edits.some((edit) => edit.source === "pi-rpc-tool-result-diff");
  const {
    visibleEdits,
    olderCount,
    newerCount,
    original,
    modified,
    selectedEditIdx,
    setSelectedEditIdx,
    windowStart,
    setWindowStart,
  } = useEditWindow(edits, undefined, undefined, { allowTotal: canShowTotalDiff });

  const selectedEdit: EditRecord | undefined =
    selectedEditIdx === "total"
      ? edits[edits.length - 1]
      : typeof selectedEditIdx === "number"
        ? edits[selectedEditIdx]
        : undefined;
  const usePiToolHunkDiff = selectedEdit?.source === "pi-rpc-tool-result-diff";
  // Cockpit always uses internal mode — these are always defined
  const noDiff =
    selectedEditIdx === undefined ||
    !setSelectedEditIdx ||
    windowStart === undefined ||
    !setWindowStart;

  // Early returns — after all hooks
  if (noDiff) return null;

  if (!selection || !selectedFile) {
    return (
      <EmptyState title="Pick a file" body="Select a file from a turn to inspect its diff here." />
    );
  }

  if (edits.length === 0) {
    return (
      <EmptyState
        title="No inline diff"
        body="This file was captured as touched, but no before/after diff payload is available for the selected turn."
      />
    );
  }

  return (
    <div className="task-cockpit-diff-pane">
      <div className="task-cockpit-diff-meta">
        <div>
          <div className="task-cockpit-diff-title">
            {selectedFile.file.path.split("/").pop() ?? selectedFile.file.path}
          </div>
          <div className="task-cockpit-diff-subtitle">
            {workspaceRelativePath(selectedFile.file.path, workspaceRoot)} · turn{" "}
            {formatTurnClock(selectedFile.turn.startedTs)}
          </div>
        </div>
        <div className="task-cockpit-diff-actions">
          {onFollowLatestChange ? (
            <button
              className={`secondary-button compact-button${followLatest ? " active" : ""}`}
              onClick={() => onFollowLatestChange(!followLatest)}
              title={followLatest ? "Following latest streamed diff" : "Manual diff pinned"}
            >
              {followLatest ? "Following latest" : "Pinned"}
            </button>
          ) : null}
        </div>
      </div>
      <div className="agent-diff-edit-tabs">
        {olderCount > 0 ? (
          <button
            className="agent-diff-overflow"
            onClick={() => setWindowStart(Math.max(0, windowStart - DIFF_EDIT_WINDOW_SIZE))}
          >
            ◄ +{olderCount} older
          </button>
        ) : null}
        {visibleEdits.map((edit, index) => {
          const absoluteIndex = windowStart + index;
          return (
            <button
              key={absoluteIndex}
              className={`agent-diff-edit-tab${selectedEditIdx === absoluteIndex ? " active" : ""}`}
              onClick={() => setSelectedEditIdx(absoluteIndex)}
            >
              edit {absoluteIndex + 1} · {relativeTime(edit.ts)}
            </button>
          );
        })}
        {newerCount > 0 ? (
          <button
            className="agent-diff-overflow"
            onClick={() =>
              setWindowStart(
                Math.min(
                  Math.max(0, edits.length - DIFF_EDIT_WINDOW_SIZE),
                  windowStart + DIFF_EDIT_WINDOW_SIZE,
                ),
              )
            }
          >
            +{newerCount} newer ►
          </button>
        ) : null}
        {edits.length > 1 && canShowTotalDiff ? (
          <button
            className={`agent-diff-edit-tab total${selectedEditIdx === "total" ? " active" : ""}`}
            onClick={() => setSelectedEditIdx("total")}
          >
            ∑ total
          </button>
        ) : null}
      </div>
      <div className="editor-pane diff-editor-pane">
        <ReadOnlyDiffViewer
          original={original}
          modified={modified}
          splitView={false}
          className={usePiToolHunkDiff ? "pi-tool-diff-cockpit" : undefined}
          testId={usePiToolHunkDiff ? "pi-tool-diff-cockpit" : "cockpit-read-only-diff-viewer"}
          hunkDiffPayload={
            usePiToolHunkDiff && selectedEdit
              ? {
                  before: selectedEdit.before,
                  after: selectedEdit.after,
                  source: selectedEdit.source,
                  toolCallId: selectedEdit.toolCallId,
                  toolName: selectedEdit.toolName,
                  hunks: selectedEdit.hunks ?? [],
                }
              : undefined
          }
        />
      </div>
    </div>
  );
}
