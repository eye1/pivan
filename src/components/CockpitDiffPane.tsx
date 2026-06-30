import { useMemo } from "react";
import type { CockpitDiffSelection, CockpitSessionFile, EditRecord } from "../types";
import { relativeTime, workspaceRelativePath } from "../utils";
import { EmptyState } from "../sharedComponents";
import { canShowAllEdits, DIFF_EDIT_WINDOW_SIZE } from "../lib/cockpit";
import { useEditWindow } from "../hooks/useEditWindow";
import { inferLanguage } from "../parsers";
import { ReadOnlyDiffViewer } from "./ReadOnlyDiffViewer";

// CockpitDiffPane

export function CockpitDiffPane({
  selection,
  files,
  followLatest = true,
  onFollowLatestChange,
  workspaceRoot = null,
}: {
  selection: CockpitDiffSelection | null;
  files: CockpitSessionFile[];
  followLatest?: boolean;
  onFollowLatestChange?: (enabled: boolean) => void;
  workspaceRoot?: string | null;
}) {
  const selectedFile = useMemo(() => {
    if (!selection) return null;
    return files.find((candidate) => candidate.path === selection.path) ?? null;
  }, [selection, files]);
  const edits = selectedFile?.edits ?? [];
  const selectedLanguage = selectedFile ? inferLanguage(selectedFile.path) : "plaintext";
  const canShowTotalDiff = canShowAllEdits(edits);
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
      <EmptyState title="Pick a file" body="Select a session file to inspect its edits here." />
    );
  }

  if (edits.length === 0) {
    return (
      <EmptyState
        title="No inline diff"
        body="This file was captured as touched, but no before/after diff payload is available for the session."
      />
    );
  }

  return (
    <div className="task-cockpit-diff-pane">
      <div className="task-cockpit-diff-meta">
        <div>
          <div className="task-cockpit-diff-title">
            {selectedFile.path.split("/").pop() ?? selectedFile.path}
          </div>
          <div className="task-cockpit-diff-subtitle">
            {workspaceRelativePath(selectedFile.path, workspaceRoot)} · {edits.length} edit
            {edits.length === 1 ? "" : "s"} across this Pi session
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
            All edits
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
          enableSyntaxHighlight
          syntaxHighlightLanguage={selectedLanguage}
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
