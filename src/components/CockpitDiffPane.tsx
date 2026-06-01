import type { MouseEvent, MutableRefObject } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CockpitDiffSelection, CockpitTurn } from "../types";
import { formatTurnClock, relativeTime, workspaceRelativePath } from "../utils";
import { EmptyState } from "../sharedComponents";
import { DIFF_EDIT_WINDOW_SIZE } from "../lib/cockpit";
import { useEditWindow } from "../hooks/useEditWindow";
import { type ComposerState, InlineCommentComposer } from "./InlineCommentComposer";
import { ReadOnlyDiffViewer } from "./ReadOnlyDiffViewer";

// ComposerHost — owns composer state, keyed by selection to auto-reset
function ComposerHost({
  controlRef,
  selection,
  onAddComment,
  onUpdateComment,
  onDeleteComment,
}: {
  controlRef: MutableRefObject<{
    openComposer: (line: number, top: number) => void;
  } | null>;
  selection: CockpitDiffSelection;
  onAddComment: (params: {
    turnId: string;
    filePath: string | null;
    lineStart: number | null;
    lineEnd: number | null;
    body: string;
  }) => void;
  onUpdateComment: (id: string, body: string) => void;
  onDeleteComment: (id: string) => void;
}) {
  const [composer, setComposer] = useState<ComposerState | null>(null);
  const composerCountRef = useRef(0);

  useEffect(() => {
    controlRef.current = {
      openComposer: (line: number, top: number) => {
        composerCountRef.current += 1;
        setComposer({
          visible: true,
          top,
          lineStart: line,
          lineEnd: line,
          body: "",
          editId: null,
          instanceId: `new-${composerCountRef.current}`,
        });
      },
    };
    return () => {
      controlRef.current = null;
    };
  }, [controlRef]);

  const handleSaveComposer = useCallback(
    (body: string) => {
      if (!composer) return;
      if (composer.editId) {
        onUpdateComment(composer.editId, body);
      } else {
        onAddComment({
          turnId: selection.turnId,
          filePath: selection.path,
          lineStart: composer.lineStart,
          lineEnd: composer.lineEnd,
          body,
        });
      }
      setComposer(null);
    },
    [composer, selection, onAddComment, onUpdateComment],
  );

  const handleCancelComposer = useCallback(() => {
    setComposer(null);
  }, []);

  const handleDeleteComposer = useCallback(() => {
    if (composer?.editId) {
      onDeleteComment(composer.editId);
    }
    setComposer(null);
  }, [composer, onDeleteComment]);

  if (!composer) return null;

  return (
    <InlineCommentComposer
      key={composer.instanceId ?? composer.editId}
      state={composer}
      onSave={handleSaveComposer}
      onCancel={handleCancelComposer}
      onDelete={composer.editId ? handleDeleteComposer : undefined}
    />
  );
}

// CockpitDiffPane

export function CockpitDiffPane({
  selection,
  turns,
  onAddComment,
  onUpdateComment,
  onDeleteComment,
  followLatest = true,
  onFollowLatestChange,
  onOpenReview,
  reviewCount = 0,
  workspaceRoot = null,
}: {
  selection: CockpitDiffSelection | null;
  turns: CockpitTurn[];
  onAddComment: (params: {
    turnId: string;
    filePath: string | null;
    lineStart: number | null;
    lineEnd: number | null;
    body: string;
  }) => void;
  onUpdateComment: (id: string, body: string) => void;
  onDeleteComment: (id: string) => void;
  followLatest?: boolean;
  onFollowLatestChange?: (enabled: boolean) => void;
  onOpenReview?: () => void;
  reviewCount?: number;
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

  const isViewingLatest = selectedEditIdx === "total" || selectedEditIdx === edits.length - 1;
  const selectedEdit =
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

  // Composer control — forwarded via ref to keyed child
  const composerControlRef = useRef<{
    openComposer: (line: number, top: number) => void;
  } | null>(null);
  const composerKey = `${selection?.turnId ?? "none"}:${selection?.path ?? "none"}`;

  const diffPaneRef = useRef<HTMLDivElement | null>(null);
  const handleModifiedLineNumberClick = useCallback(
    (line: number, event: MouseEvent<HTMLTableCellElement>) => {
      const paneTop = diffPaneRef.current?.getBoundingClientRect().top ?? 0;
      const cellTop = event.currentTarget.getBoundingClientRect().top;
      composerControlRef.current?.openComposer(line, Math.max(0, cellTop - paneTop));
    },
    [],
  );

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
            {!isViewingLatest ? (
              <span className="review-non-latest-hint">
                {" "}
                · switch to latest edit to add comments
              </span>
            ) : null}
          </div>
        </div>
        <div className="task-cockpit-diff-actions">
          {onOpenReview ? (
            <button
              className="secondary-button compact-button"
              onClick={onOpenReview}
              title="Open review panel for the selected diff"
            >
              Review{reviewCount > 0 ? ` (${reviewCount})` : ""}
            </button>
          ) : null}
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
      <div
        ref={diffPaneRef}
        className="editor-pane diff-editor-pane"
        style={{ position: "relative" }}
      >
        {isViewingLatest ? (
          <div className="review-gutter-hint">Click line numbers to add review comments</div>
        ) : null}
        <ReadOnlyDiffViewer
          original={original}
          modified={modified}
          splitView={false}
          className={usePiToolHunkDiff ? "pi-tool-diff-cockpit" : undefined}
          testId={usePiToolHunkDiff ? "pi-tool-diff-cockpit" : "cockpit-read-only-diff-viewer"}
          hunkDiffPayload={
            usePiToolHunkDiff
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
          onModifiedLineNumberClick={isViewingLatest ? handleModifiedLineNumberClick : undefined}
        />
        <ComposerHost
          key={composerKey}
          controlRef={composerControlRef}
          selection={selection}
          onAddComment={onAddComment}
          onUpdateComment={onUpdateComment}
          onDeleteComment={onDeleteComment}
        />
      </div>
    </div>
  );
}
