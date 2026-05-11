import { useState } from "react";
import type { CockpitDiffSelection, CockpitTurn, ReviewComment } from "../types";
import { workspaceRelativePath } from "../utils";

// ReviewPanel — right-rail review surface for T031

export function ReviewPanel({
  comments,
  turns,
  cockpitDiffSelection,
  overallBody,
  onSetOverallBody,
  onUpdateComment,
  onDeleteComment,
  onSubmitReview,
  onNavigateToComment,
  liveTerminalSessionId,
}: {
  comments: ReviewComment[];
  turns: CockpitTurn[];
  cockpitDiffSelection: CockpitDiffSelection | null;
  overallBody: string;
  onSetOverallBody: (body: string) => void;
  onUpdateComment: (id: string, body: string) => void;
  onDeleteComment: (id: string) => void;
  onSubmitReview: (overallBody: string) => void;
  onNavigateToComment: (filePath: string, lineStart: number) => void;
  liveTerminalSessionId: number | null;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editBody, setEditBody] = useState("");

  const turnId = cockpitDiffSelection?.turnId ?? null;
  const turn = turnId ? (turns.find((t) => t.turnId === turnId) ?? null) : null;

  // Only inline comments (overall is local state, consumed on submit)
  const inlineComments = comments.filter((c) => c.lineStart !== null);

  const turnInProgress = turn?.status === "in_progress";
  const hasContent = inlineComments.length > 0 || overallBody.trim().length > 0;
  const canSubmit = hasContent && !turnInProgress && liveTerminalSessionId !== null;

  // Group inline comments by file
  const byFile = new Map<string, ReviewComment[]>();
  for (const c of inlineComments) {
    const key = c.filePath ?? "";
    if (!byFile.has(key)) byFile.set(key, []);
    byFile.get(key)!.push(c);
  }
  const fileGroups = [...byFile.entries()].sort(([a], [b]) => a.localeCompare(b));

  function handleStartEdit(comment: ReviewComment) {
    setEditingId(comment.id);
    setEditBody(comment.body);
  }

  function handleSaveEdit() {
    if (editingId && editBody.trim()) {
      onUpdateComment(editingId, editBody.trim());
    }
    setEditingId(null);
    setEditBody("");
  }

  function handleCancelEdit() {
    setEditingId(null);
    setEditBody("");
  }

  function handleSubmit() {
    onSubmitReview(overallBody.trim());
    onSetOverallBody("");
  }

  return (
    <div className="review-panel">
      <div className="review-panel-header">
        <span>💬 Review ({inlineComments.length})</span>
        {turn ? (
          <span className="review-panel-turn-label">· Turn {formatTurnClock(turn.startedTs)}</span>
        ) : null}
        {turnInProgress ? (
          <span className="review-panel-status-hint">· agent still working</span>
        ) : null}
      </div>

      {!turnId ? (
        <div className="review-panel-empty">
          Select a turn in the timeline, then click line numbers in the diff to add inline comments.
        </div>
      ) : (
        <>
          {/* Inline comments grouped by file */}
          {fileGroups.length > 0 ? (
            <div className="review-panel-comments">
              {fileGroups.map(([filePath, fileComments]) => (
                <div key={filePath} className="review-panel-file-group">
                  <div className="review-panel-file-label">
                    {workspaceRelativePath(filePath, null).split("/").pop() ?? filePath}
                    <span className="review-panel-file-path">
                      {" "}
                      · {workspaceRelativePath(filePath, null)}
                    </span>
                  </div>
                  {fileComments
                    .sort((a, b) => (a.lineStart ?? 0) - (b.lineStart ?? 0))
                    .map((c) => (
                      <div key={c.id} className="review-panel-comment-row">
                        {editingId === c.id ? (
                          <div className="review-panel-edit-inline">
                            <textarea
                              className="review-panel-edit-textarea"
                              value={editBody}
                              onChange={(e) => setEditBody(e.target.value)}
                              rows={3}
                              onKeyDown={(e) => {
                                if (e.key === "Escape") handleCancelEdit();
                              }}
                            />
                            <div className="review-panel-edit-actions">
                              <button
                                className="secondary-button compact-button"
                                onClick={handleCancelEdit}
                              >
                                Cancel
                              </button>
                              <button
                                className="secondary-button compact-button active-toggle"
                                onClick={handleSaveEdit}
                                disabled={!editBody.trim()}
                              >
                                Save
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <button
                              className="review-panel-comment-nav"
                              onClick={() => onNavigateToComment(filePath, c.lineStart!)}
                              title="Navigate to this line"
                            >
                              <span className="review-panel-line-badge">L{c.lineStart}</span>
                            </button>
                            <div className="review-panel-comment-body">
                              <div className="review-panel-comment-text">{c.body}</div>
                            </div>
                            <div className="review-panel-comment-actions">
                              <button
                                className="secondary-button compact-button"
                                onClick={() => handleStartEdit(c)}
                              >
                                edit
                              </button>
                              <button
                                className="secondary-button compact-button"
                                onClick={() => onDeleteComment(c.id)}
                              >
                                del
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    ))}
                </div>
              ))}
            </div>
          ) : null}

          {/* Overall comment — local state, consumed on submit */}
          <div className="review-panel-overall">
            <div className="review-panel-overall-label">Overall</div>
            <textarea
              className="review-panel-overall-textarea"
              value={overallBody}
              onChange={(e) => onSetOverallBody(e.target.value)}
              placeholder="Overall review note for this turn..."
              rows={3}
            />
          </div>

          {/* Submit button */}
          <div className="review-panel-submit">
            {!liveTerminalSessionId ? (
              <div className="review-panel-error">
                No live agent terminal — focus an agent terminal first.
              </div>
            ) : null}
            {turnInProgress ? (
              <div className="review-panel-hint">Wait — agent still working</div>
            ) : null}
            <button
              className="secondary-button active-toggle review-submit-button"
              onClick={handleSubmit}
              disabled={!canSubmit}
              title={
                !hasContent
                  ? "Add at least one comment"
                  : turnInProgress
                    ? "Agent still working"
                    : !liveTerminalSessionId
                      ? "No live terminal"
                      : ""
              }
            >
              Submit Review {inlineComments.length > 0 ? `(${inlineComments.length})` : ""} →
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function formatTurnClock(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}
