import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DiffEditor } from "@monaco-editor/react";
import type { CockpitDiffSelection, CockpitTurn, ReviewComment } from "./types";
import { inferLanguage } from "./parsers";
import { relativeTime, workspaceRelativePath } from "./utils";
import { EmptyState } from "./components";
import { DIFF_EDIT_WINDOW_SIZE } from "./agentDiffWindow";
import { useEditWindow } from "./hooks/useEditWindow";

// ---------------------------------------------------------------------------
// Diff model key + path helpers
// ---------------------------------------------------------------------------

export function cockpitDiffKey(turnId: string, editIdx: number | "total", path: string): string {
  return `${turnId}:${String(editIdx)}:${path}`;
}

export function cockpitDiffModelPaths(turnId: string, editIdx: number | "total", path: string) {
  const segment = `${turnId}/${String(editIdx)}/${path}`;
  return {
    originalModelPath: `cockpit-original://${segment}`,
    modifiedModelPath: `cockpit-modified://${segment}`,
  };
}

// ---------------------------------------------------------------------------
// Inline comment composer (floating overlay, not a Monaco content widget)
// ---------------------------------------------------------------------------

type ComposerState = {
  visible: boolean;
  top: number;
  lineStart: number;
  lineEnd: number;
  body: string;
  editId: string | null;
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
    setBody(state.body);
  }, [state.body]);

  useEffect(() => {
    textareaRef.current?.focus();
  }, []);

  return (
    <div className="review-composer-overlay" style={{ top: `${state.top}px` }}>
      <div className="review-composer-header">
        L{state.lineStart}{state.lineEnd !== state.lineStart ? `–${state.lineEnd}` : ""}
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
        <button className="secondary-button compact-button" onClick={onCancel}>Cancel</button>
        {state.editId && onDelete ? (
          <button className="secondary-button compact-button danger-button" onClick={onDelete}>Delete</button>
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

// ---------------------------------------------------------------------------
// CockpitDiffPane
// ---------------------------------------------------------------------------

export function CockpitDiffPane({
  selection,
  turns,
  comments,
  onAddComment,
  onUpdateComment,
  onDeleteComment,
}: {
  selection: CockpitDiffSelection | null;
  turns: CockpitTurn[];
  comments: ReviewComment[];
  onAddComment: (params: { turnId: string; filePath: string | null; lineStart: number | null; lineEnd: number | null; body: string }) => void;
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
  const { visibleEdits, olderCount, newerCount, original, modified, selectedEditIdx, setSelectedEditIdx, windowStart, setWindowStart } = useEditWindow(edits);

  // Glyph margin + composer state
  const editorRef = useRef<any>(null);
  const monacoRef = useRef<any>(null);
  const decorationsRef = useRef<string[]>([]);
  const [composer, setComposer] = useState<ComposerState | null>(null);
  const shiftClickRef = useRef<number | null>(null);

  // Filter comments for the currently selected file + turn
  const fileComments = useMemo(
    () =>
      comments.filter(
        (c) =>
          c.filePath === selection?.path &&
          c.turnId === selection?.turnId &&
          c.lineStart !== null,
      ),
    [comments, selection],
  );

  const isLatestEdit = selectedEditIdx === "total" || selectedEditIdx === edits.length - 1;
  const isViewingLatest = isLatestEdit;

  // onMount: store editor/monaco refs, set up gutter click handler
  const handleDiffMount = useCallback(
    (_editor: any, monaco: any) => {
      const modifiedEditor = _editor.getModifiedEditor();
      editorRef.current = modifiedEditor;
      monacoRef.current = monaco;

      modifiedEditor.onMouseDown((e: any) => {
        const targetType = e.target?.type;
        if (
          targetType !== monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN &&
          targetType !== monaco.editor.MouseTargetType.GUTTER_LINE_NUMBERS
        ) {
          return;
        }
        const line = e.target?.position?.lineNumber;
        if (!line) return;

        if (e.event.shiftKey && shiftClickRef.current !== null) {
          // Multi-line range
          const start = Math.min(shiftClickRef.current, line);
          const end = Math.max(shiftClickRef.current, line);
          shiftClickRef.current = null;
          const top = modifiedEditor.getTopForLineNumber(start) - modifiedEditor.getScrollTop();
          setComposer({ visible: true, top, lineStart: start, lineEnd: end, body: "", editId: null });
        } else {
          // Check if clicking an existing comment marker
          const existingComment = fileComments.find(
            (c) => c.lineStart !== null && line >= c.lineStart && line <= (c.lineEnd ?? c.lineStart),
          );
          if (existingComment) {
            shiftClickRef.current = null;
            const top = modifiedEditor.getTopForLineNumber(existingComment.lineStart!) - modifiedEditor.getScrollTop();
            setComposer({
              visible: true,
              top,
              lineStart: existingComment.lineStart!,
              lineEnd: existingComment.lineEnd ?? existingComment.lineStart!,
              body: existingComment.body,
              editId: existingComment.id,
            });
            return;
          }
          // New comment at single line
          shiftClickRef.current = line;
          const top = modifiedEditor.getTopForLineNumber(line) - modifiedEditor.getScrollTop();
          setComposer({ visible: true, top, lineStart: line, lineEnd: line, body: "", editId: null });
        }
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // Update glyph margin decorations when comments change
  useEffect(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    if (!editor || !monaco) return;

    // Clear old
    editor.deltaDecorations(decorationsRef.current, []);

    if (!isViewingLatest || fileComments.length === 0) {
      decorationsRef.current = [];
      return;
    }

    const newDecorations = fileComments.map((c) => ({
      range: new monaco.Range(c.lineStart!, 1, c.lineEnd ?? c.lineStart!, 1),
      options: {
        glyphMarginClassName: "review-comment-glyph",
        glyphMarginHoverMessage: { value: c.body.slice(0, 200) },
      },
    }));

    decorationsRef.current = editor.deltaDecorations([], newDecorations);
  }, [fileComments, isViewingLatest]);

  // Clear composer when selection changes
  useEffect(() => {
    setComposer(null);
    shiftClickRef.current = null;
  }, [selection?.turnId, selection?.path]);

  // Wrap callbacks with turn/file context
  const handleSaveComposer = useCallback(
    (body: string) => {
      if (!composer || !selection) return;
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
      shiftClickRef.current = null;
    },
    [composer, selection, onAddComment, onUpdateComment],
  );

  const handleCancelComposer = useCallback(() => {
    setComposer(null);
    shiftClickRef.current = null;
  }, []);

  const handleDeleteComposer = useCallback(() => {
    if (composer?.editId) {
      onDeleteComment(composer.editId);
    }
    setComposer(null);
    shiftClickRef.current = null;
  }, [composer, onDeleteComment]);

  if (!selection || !selectedFile) {
    return <EmptyState title="Pick a file" body="Select a file from a turn to inspect its diff here." />;
  }

  if (edits.length === 0) {
    return <EmptyState title="No inline diff" body="This file was captured as touched, but no before/after diff payload is available for the selected turn." />;
  }

  return (
    <div className="task-cockpit-diff-pane">
      <div className="task-cockpit-diff-meta">
        <div>
          <div className="task-cockpit-diff-title">{selectedFile.file.path.split("/").pop() ?? selectedFile.file.path}</div>
          <div className="task-cockpit-diff-subtitle">
            {workspaceRelativePath(selectedFile.file.path, null)} · turn {formatTurnClock(selectedFile.turn.startedTs)}
            {!isViewingLatest ? <span className="review-non-latest-hint"> · switch to latest edit to add comments</span> : null}
          </div>
        </div>
      </div>
      <div className="agent-diff-edit-tabs">
        {olderCount > 0 ? (
          <button className="agent-diff-overflow" onClick={() => setWindowStart(Math.max(0, windowStart - DIFF_EDIT_WINDOW_SIZE))}>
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
          <button className="agent-diff-overflow" onClick={() => setWindowStart(Math.min(Math.max(0, edits.length - DIFF_EDIT_WINDOW_SIZE), windowStart + DIFF_EDIT_WINDOW_SIZE))}>
            +{newerCount} newer ►
          </button>
        ) : null}
        {edits.length > 1 ? (
          <button className={`agent-diff-edit-tab total${selectedEditIdx === "total" ? " active" : ""}`} onClick={() => setSelectedEditIdx("total")}>
            ∑ total
          </button>
        ) : null}
      </div>
      <div className="editor-pane diff-editor-pane" style={{ position: "relative" }}>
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
            fontSize: 13,
            automaticLayout: true,
            glyphMargin: true,
          }}
        />
        {composer ? (
          <InlineCommentComposer
            state={composer}
            onSave={handleSaveComposer}
            onCancel={handleCancelComposer}
            onDelete={composer.editId ? handleDeleteComposer : undefined}
          />
        ) : null}
      </div>
    </div>
  );
}

function formatTurnClock(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}
