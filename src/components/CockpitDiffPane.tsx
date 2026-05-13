import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MutableRefObject } from "react";
import { DiffEditor } from "@monaco-editor/react";
import type { CockpitDiffSelection, CockpitTurn } from "../types";
import { inferLanguage } from "../parsers";
import { formatTurnClock, relativeTime, workspaceRelativePath } from "../utils";
import { EmptyState } from "../sharedComponents";
import { DIFF_EDIT_WINDOW_SIZE } from "../lib/agentDiffWindow";
import { useEditWindow } from "../hooks/useEditWindow";
import { cockpitDiffKey, cockpitDiffModelPaths } from "../lib/cockpitDiffModel";

// Inline comment composer (floating overlay, not a Monaco content widget)

type ComposerState = {
  visible: boolean;
  top: number;
  lineStart: number;
  lineEnd: number;
  body: string;
  editId: string | null;
  instanceId?: string; // unique per composer instance, for key-prop remount
};

function InlineCommentComposer({
  state,
  onSave,
  onCancel,
  onDelete,
}: {
  state: ComposerState;
  onSave: (body: string) => void;
  onCancel: () => void;
  onDelete?: () => void;
}) {
  const [body, setBody] = useState(state.body);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    textareaRef.current?.focus();
  }, []);

  return (
    <div className="review-composer-overlay" style={{ top: `${state.top}px` }}>
      <div className="review-composer-header">
        L{state.lineStart}
        {state.lineEnd !== state.lineStart ? `–${state.lineEnd}` : ""}
        {state.editId ? " · edit" : " · new"}
      </div>
      <textarea
        ref={textareaRef}
        className="review-composer-textarea"
        value={body}
        onChange={(e) => setBody(e.target.value)}
        rows={3}
        placeholder="Write your review comment..."
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onCancel();
          }
        }}
      />
      <div className="review-composer-actions">
        <button className="secondary-button compact-button" onClick={onCancel}>
          Cancel
        </button>
        {state.editId && onDelete ? (
          <button className="secondary-button compact-button danger-button" onClick={onDelete}>
            Delete
          </button>
        ) : null}
        <button
          className="secondary-button compact-button active-toggle"
          onClick={() => onSave(body)}
          disabled={!body.trim()}
        >
          {state.editId ? "Update" : "Save"}
        </button>
      </div>
    </div>
  );
}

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
}) {
  const selectedFile = useMemo(() => {
    if (!selection) return null;
    const turn = turns.find((candidate) => candidate.turnId === selection.turnId);
    const file = turn?.files[selection.path];
    return turn && file ? { turn, file } : null;
  }, [selection, turns]);
  const edits = selectedFile?.file.edits ?? [];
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
  } = useEditWindow(edits);

  const isLatestEdit = selectedEditIdx === "total" || selectedEditIdx === edits.length - 1;
  const isViewingLatest = isLatestEdit;
  // Cockpit always uses internal mode — these are always defined
  const noDiff =
    selectedEditIdx === undefined ||
    !setSelectedEditIdx ||
    windowStart === undefined ||
    !setWindowStart;

  // Composer control — bridged via ref to keyed child
  const composerControlRef = useRef<{
    openComposer: (line: number, top: number) => void;
  } | null>(null);
  const composerKey = `${selection?.turnId ?? "none"}:${selection?.path ?? "none"}`;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const handleDiffMount = useCallback((_editor: any, monaco: any) => {
    const modifiedEditor = _editor.getModifiedEditor();
    modifiedEditor.onMouseDown(
      (e: { target?: { type?: unknown; position?: { lineNumber?: number } } }) => {
        const targetType = e.target?.type;
        if (
          targetType !== monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN &&
          targetType !== monaco.editor.MouseTargetType.GUTTER_LINE_NUMBERS
        ) {
          return;
        }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const line = (e.target as any)?.position?.lineNumber as number | undefined;
        if (!line) return;
        const top = modifiedEditor.getTopForLineNumber(line) - modifiedEditor.getScrollTop();
        composerControlRef.current?.openComposer(line, top);
      },
    );
  }, []);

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
            {workspaceRelativePath(selectedFile.file.path, null)} · turn{" "}
            {formatTurnClock(selectedFile.turn.startedTs)}
            {!isViewingLatest ? (
              <span className="review-non-latest-hint">
                {" "}
                · switch to latest edit to add comments
              </span>
            ) : null}
          </div>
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
        {edits.length > 1 ? (
          <button
            className={`agent-diff-edit-tab total${selectedEditIdx === "total" ? " active" : ""}`}
            onClick={() => setSelectedEditIdx("total")}
          >
            ∑ total
          </button>
        ) : null}
      </div>
      <div className="editor-pane diff-editor-pane" style={{ position: "relative" }}>
        {isViewingLatest ? (
          <div className="review-gutter-hint">Click line numbers to add review comments</div>
        ) : null}
        <DiffEditor
          key={cockpitDiffKey(selection.turnId, selectedEditIdx, selection.path)}
          height="100%"
          original={original}
          modified={modified}
          {...cockpitDiffModelPaths(selection.turnId, selectedEditIdx, selection.path)}
          language={inferLanguage(selectedFile.file.path)}
          theme="vs-dark"
          onMount={handleDiffMount}
          options={{
            readOnly: true,
            renderSideBySide: false,
            hideUnchangedRegions: { enabled: true, minimumLineCount: 1, contextLineCount: 3 },
            minimap: { enabled: false },
            scrollbar: { verticalScrollbarSize: 6, horizontalScrollbarSize: 6, useShadows: false },
            overviewRulerLanes: 0,
            hideCursorInOverviewRuler: true,
            scrollBeyondLastLine: false,
            scrollBeyondLastColumn: 0,
            fontSize: 13,
            automaticLayout: true,
          }}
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
