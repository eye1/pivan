import { useCallback, useEffect, useMemo, useRef } from "react";
import type { AgentStatus, CockpitDiffSelection, CockpitTurn, EditRecord, EpicSummary, OpenTab, ReviewComment, TaskSummary } from "./types";
import { clamp, parseChecklistDocument, parseTraceDocument } from "./parsers";
import { EmptyState, MarkdownContent } from "./components";
import { TaskStatusCockpitMeta, ChecklistStructuredPane } from "./StructuredChecklistPane";
import { TracePreviewPane } from "./StructuredTracePane";
import { CockpitTurnTimeline, getVisibleTurns, getTurnFiles } from "./CockpitTurnTimeline";
import { CockpitDiffPane } from "./CockpitDiffPane";
import { ReviewPanel } from "./ReviewPanel";
import { workspaceRelativePath } from "./utils";
import { terminalWrite } from "./services/terminal";
import { formatReviewMessage } from "./reviewSubmission";

// ---------------------------------------------------------------------------
// TaskCockpitPane — main live cockpit surface
// ---------------------------------------------------------------------------

export function TaskCockpitPane({
  task,
  epic,
  checklistPath,
  checklistContent,
  tracePath,
  traceContent,
  isWhatsLeftExpanded,
  onToggleWhatsLeft,
  onOpenMarkdownLink,
  onOpenTaskArtifact,
  workspaceRoot,
  editingNowPath,
  turns,
  autoCommitEnabled,
  liveAgentStatus,
  liveDiffAvailable,
  liveDiffEnabled,
  onToggleAutoCommit,
  onToggleLiveDiff,
  cockpitDiffSelection,
  onSetCockpitDiffSelection,
  onRevealFile,
  onOpenAgentDiffTab,
  isCockpitRailExpanded,
  activeCockpitRailPanel,
  onToggleRailExpanded,
  onSelectChecklistPanel,
  onSelectTracePanel,
  onSelectReviewPanel,
  commentsForLiveSession: _commentsForLiveSession,
  commentsForSelectedTurn,
  overallForTurn,
  setOverallForTurn,
  cockpitDiffSelectionTurnId: _cockpitDiffSelectionTurnId,
  liveTerminalSessionId,
  cockpitRailWidth,
  setCockpitRailWidth,
  onAddComment,
  onUpdateComment,
  onDeleteComment,
  onClearTurnComments,
}: {
  task: TaskSummary | null;
  epic: EpicSummary | null;
  checklistPath: string | null;
  checklistContent: string;
  tracePath: string | null;
  traceContent: string | null;
  isWhatsLeftExpanded: boolean;
  onToggleWhatsLeft: () => void;
  onOpenMarkdownLink: (path: string, href: string | undefined) => void;
  onOpenTaskArtifact: (fileName: string) => void;
  workspaceRoot: string | null;
  editingNowPath: string | null;
  turns: CockpitTurn[];
  autoCommitEnabled: boolean;
  liveAgentStatus: AgentStatus;
  liveDiffAvailable: boolean;
  liveDiffEnabled: boolean;
  onToggleAutoCommit: () => void;
  onToggleLiveDiff: () => void;
  cockpitDiffSelection: CockpitDiffSelection | null;
  onSetCockpitDiffSelection: (selection: CockpitDiffSelection | null) => void;
  onRevealFile: (path: string) => void;
  onOpenAgentDiffTab: (path: string, edits: EditRecord[]) => void;
  isCockpitRailExpanded: boolean;
  activeCockpitRailPanel: "checklist" | "trace" | "review" | "diff";
  onToggleRailExpanded: () => void;
  onSelectChecklistPanel: () => void;
  onSelectTracePanel: () => void;
  onSelectReviewPanel: () => void;
  commentsForLiveSession: ReviewComment[];
  commentsForSelectedTurn: (turnId: string | null) => ReviewComment[];
  overallForTurn: (turnId: string | null) => string;
  setOverallForTurn: (turnId: string | null, body: string) => void;
  cockpitDiffSelectionTurnId: string | null;
  liveTerminalSessionId: number | null;
  cockpitRailWidth: number;
  setCockpitRailWidth: (value: number) => void;
  onAddComment: (params: { turnId: string; filePath: string | null; lineStart: number | null; lineEnd: number | null; body: string }) => void;
  onUpdateComment: (id: string, body: string) => void;
  onDeleteComment: (id: string) => void;
  onClearTurnComments: (turnId: string) => void;
}) {
  const checklistTab: OpenTab | null = checklistPath
    ? {
        id: `task-cockpit-checklist:${checklistPath}`,
        path: checklistPath,
        name: "checklist.md",
        content: checklistContent,
        savedContent: checklistContent,
        isDirty: false,
        language: "markdown",
        isMarkdown: true,
        isImage: false,
        imageUrl: null,
        isReadOnly: true,
        kind: "task-artifact",
      }
    : null;
  const traceTab: OpenTab | null = tracePath
    ? {
        id: `task-cockpit-trace:${tracePath}`,
        path: tracePath,
        name: "trace.md",
        content: traceContent ?? "",
        savedContent: traceContent ?? "",
        isDirty: false,
        language: "markdown",
        isMarkdown: true,
        isImage: false,
        imageUrl: null,
        isReadOnly: true,
        kind: "task-artifact",
      }
    : null;
  const structuredChecklist = checklistTab ? parseChecklistDocument(checklistContent) : null;
  const structuredTrace = traceContent ? parseTraceDocument(traceContent) : null;
  const visibleTurns = useMemo(() => getVisibleTurns(turns), [turns]);
  const lastAutoSelectedKeyRef = useRef<string | null>(null);
  const previousLiveDiffEnabledRef = useRef<boolean>(liveDiffEnabled);

  useEffect(() => {
    const newestTurn = visibleTurns[0];
    const firstFile = newestTurn ? getTurnFiles(newestTurn)[0] ?? null : null;
    const newestKey = firstFile ? `${newestTurn!.turnId}:${firstFile.path}:${firstFile.lastEditTs}` : null;
    const wasLiveDiffEnabled = previousLiveDiffEnabledRef.current;
    previousLiveDiffEnabledRef.current = liveDiffEnabled;

    if (!newestTurn) {
      lastAutoSelectedKeyRef.current = null;
      if (cockpitDiffSelection !== null) onSetCockpitDiffSelection(null);
      return;
    }

    if (!firstFile) {
      return;
    }

    if (liveDiffEnabled) {
      const justEnabled = !wasLiveDiffEnabled;
      const newestChanged = newestKey !== lastAutoSelectedKeyRef.current;
      if (!justEnabled && !newestChanged) {
        return;
      }
      lastAutoSelectedKeyRef.current = newestKey;
      onSetCockpitDiffSelection({ turnId: newestTurn.turnId, path: firstFile.path });
      return;
    }

    lastAutoSelectedKeyRef.current = newestKey;
    if (cockpitDiffSelection === null) {
      return;
    }
    const selectedTurn = visibleTurns.find((turn) => turn.turnId === cockpitDiffSelection.turnId);
    if (selectedTurn && selectedTurn.files[cockpitDiffSelection.path]) {
      return;
    }
    onSetCockpitDiffSelection(null);
  }, [visibleTurns, liveDiffEnabled, cockpitDiffSelection, onSetCockpitDiffSelection]);

  // Submit review handler — targets the turn's original terminal session
  const handleSubmitReview = useCallback(async (overallBody: string) => {
    const turnId = cockpitDiffSelection?.turnId;
    if (!turnId) return;

    const turnComments = commentsForSelectedTurn(turnId);
    const turn = turns.find((t) => t.turnId === turnId);
    if (!turn) return;

    // Target the session that generated the turn, not the currently focused one
    const targetSessionId = turn.guiTerminalSessionId;
    const formatted = formatReviewMessage(turn, turnComments, workspaceRoot ?? "", overallBody);

    try {
      await terminalWrite(targetSessionId, formatted);
      onClearTurnComments(turnId);
    } catch {
      // submission error handled by caller
    }
  }, [cockpitDiffSelection, commentsForSelectedTurn, turns, workspaceRoot, onClearTurnComments]);

  // Auto-open review panel when first comment is added (if not already open)
  const prevCommentCountRef = useRef(0);
  const commentCount = cockpitDiffSelection
    ? commentsForSelectedTurn(cockpitDiffSelection.turnId).filter((c) => c.lineStart !== null).length
    : 0;
  useEffect(() => {
    if (commentCount > prevCommentCountRef.current && commentCount > 0) {
      onSelectReviewPanel?.();
    }
    prevCommentCountRef.current = commentCount;
  }, [commentCount, onSelectReviewPanel]);

  // Rail panel drag resize
  const railResizeRef = useRef<HTMLDivElement | null>(null);

  function startRailResize(event: React.MouseEvent<HTMLDivElement>) {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = cockpitRailWidth;
    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    const onMove = (e: MouseEvent) => {
      setCockpitRailWidth(clamp(startWidth - (e.clientX - startX), 180, 600));
    };
    const onUp = () => {
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevSelect;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  return (
    <div className="task-cockpit-surface">
      <section className="task-cockpit-header">
        <div className="task-cockpit-title-block">
          <div className="task-cockpit-title-row">
            {epic ? <span className="task-cockpit-epic-chip">{epic.id}</span> : null}
            <div className="task-cockpit-title">{task ? `${task.id} — ${task.slug}` : "No live task"}</div>
            {task ? <TaskStatusCockpitMeta task={task} /> : null}
          </div>
          {editingNowPath ? (
            <div className="task-cockpit-live-row">
              <span className="agent-activity-dot pulsing" />
              <button className="agent-activity-file-link" onClick={() => onRevealFile(editingNowPath)}>
                {workspaceRelativePath(editingNowPath, workspaceRoot)}
              </button>
            </div>
          ) : null}
        </div>
        <div className="task-cockpit-actions">
          <div className="session-control-cluster">
            <span className="session-control-cluster-label">Session</span>
            <div className="session-control-cluster-buttons">
              <button className={liveDiffEnabled ? "secondary-button compact-button status-toggle-button active-toggle" : "secondary-button compact-button status-toggle-button off"} onClick={onToggleLiveDiff} disabled={!liveDiffAvailable} title={!liveDiffAvailable ? "Select a live terminal session first" : liveDiffEnabled ? "Auto-follow diffs on" : "Auto-follow diffs off"}>
                <span className={liveDiffEnabled ? "session-control-icon on" : "session-control-icon off"}>{liveDiffEnabled ? "●" : "○"}</span>
                Auto-follow diffs
              </button>
              <button className={autoCommitEnabled ? "secondary-button compact-button status-toggle-button active-toggle" : "secondary-button compact-button status-toggle-button off"} onClick={onToggleAutoCommit} title={autoCommitEnabled ? "Auto-commit on" : "Auto-commit off"}>
                <span className={autoCommitEnabled ? "session-control-icon on" : "session-control-icon off"}>{autoCommitEnabled ? "●" : "○"}</span>
                Auto-commit
              </button>
              {liveAgentStatus === "awaiting-input" ? <span className="approval-needed-chip">Approval/input needed</span> : null}
            </div>
          </div>
          <button className="secondary-button compact-button" onClick={() => onOpenTaskArtifact("checklist.md")} disabled={!task}>📋 Checklist</button>
          <button className="secondary-button compact-button" onClick={() => onOpenTaskArtifact("plan.md")} disabled={!task?.latestVersion}>📝 Plan</button>
          <button className="secondary-button compact-button" onClick={() => onOpenTaskArtifact("trace.md")} disabled={!task?.latestVersion}>🕘 Trace</button>
          <button className="secondary-button compact-button" onClick={() => onOpenTaskArtifact("reveal")} disabled={!task}>📁 Reveal</button>
        </div>
      </section>

      <div
        className={`task-cockpit-grid review-layout${isCockpitRailExpanded ? " checklist-open" : " checklist-closed"}`}
        style={{ ["--rail-width" as string]: `${cockpitRailWidth}px` }}
      >
        <section className="task-cockpit-column task-cockpit-timeline-column">
          <CockpitTurnTimeline
            turns={visibleTurns}
            selected={cockpitDiffSelection}
            workspaceRoot={workspaceRoot}
            onSelect={onSetCockpitDiffSelection}
            onRevealFile={onRevealFile}
            onOpenAgentDiffTab={onOpenAgentDiffTab}
          />
        </section>

        <section className="task-cockpit-column task-cockpit-diff-column">
          <CockpitDiffPane
            selection={cockpitDiffSelection}
            turns={visibleTurns}
            onAddComment={onAddComment}
            onUpdateComment={onUpdateComment}
            onDeleteComment={onDeleteComment}
          />
        </section>

        {isCockpitRailExpanded ? (
          <>
            <div
              className="cockpit-rail-resizer"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize side panel"
              ref={railResizeRef}
              onMouseDown={startRailResize}
            >
              <button
                className="sidebar-collapse-btn"
                onClick={(e) => { e.stopPropagation(); onToggleRailExpanded(); }}
                title="Hide side panel"
                aria-label="Hide side panel"
              >
                ▶
              </button>
            </div>

            <section className="task-cockpit-column task-cockpit-rail-column open">
          <div className="task-cockpit-rail-controls">
            {isCockpitRailExpanded ? (
              <div className="task-cockpit-rail-tabs">
                <button
                  type="button"
                  className={`secondary-button compact-button${activeCockpitRailPanel === "checklist" ? " active-toggle" : ""}`}
                  onClick={onSelectChecklistPanel}
                  title="Checklist"
                >
                  📋 Checklist
                </button>
                <button
                  type="button"
                  className={`secondary-button compact-button${activeCockpitRailPanel === "trace" ? " active-toggle" : ""}`}
                  onClick={onSelectTracePanel}
                  title="Trace"
                >
                  🕘 Trace
                </button>
                <button
                  type="button"
                  className={`secondary-button compact-button${activeCockpitRailPanel === "review" ? " active-toggle" : ""}`}
                  onClick={onSelectReviewPanel}
                  title="Review"
                >
                  💬 Review
                </button>
              </div>
            ) : null}
          </div>

          {isCockpitRailExpanded && activeCockpitRailPanel === "checklist" ? (
            !task || !checklistTab || !structuredChecklist ? (
              <EmptyState title="No live task" body="Select or activate a task in the live terminal session to populate the cockpit." />
            ) : structuredChecklist.hasStructuredSurface ? (
              <ChecklistStructuredPane
                tab={checklistTab}
                document={structuredChecklist}
                isWhatsLeftExpanded={isWhatsLeftExpanded}
                onToggleWhatsLeft={onToggleWhatsLeft}
                onOpenMarkdownLink={(href) => onOpenMarkdownLink(checklistTab.path, href)}
                mode="cockpit"
              />
            ) : (
              <div className="markdown-preview">
                <MarkdownContent tab={checklistTab} content={checklistContent} onOpenMarkdownLink={(href) => onOpenMarkdownLink(checklistTab.path, href)} />
              </div>
            )
          ) : null}

          {isCockpitRailExpanded && activeCockpitRailPanel === "trace" ? (
            <section className="task-cockpit-trace-drawer">
              {!task ? (
                <EmptyState title="No live trace" body="Trace history appears here once the live session is working on a task." />
              ) : traceTab && structuredTrace?.hasStructuredSurface ? (
                <TracePreviewPane tab={traceTab} document={structuredTrace} onOpenMarkdownLink={(href) => onOpenMarkdownLink(tracePath!, href)} />
              ) : traceTab ? (
                <div className="markdown-preview">
                  <MarkdownContent tab={traceTab} content={traceContent ?? ""} onOpenMarkdownLink={(href) => onOpenMarkdownLink(tracePath!, href)} />
                </div>
              ) : (
                <EmptyState title="Trace unavailable" body="This task has no readable trace artifact yet." />
              )}
            </section>
          ) : null}

          {isCockpitRailExpanded && activeCockpitRailPanel === "review" ? (
            <ReviewPanel
              comments={cockpitDiffSelection ? commentsForSelectedTurn(cockpitDiffSelection.turnId) : []}
              turns={visibleTurns}
              cockpitDiffSelection={cockpitDiffSelection}
              overallBody={overallForTurn(cockpitDiffSelection?.turnId ?? null)}
              onSetOverallBody={(body) => setOverallForTurn(cockpitDiffSelection?.turnId ?? null, body)}
              onUpdateComment={onUpdateComment}
              onDeleteComment={onDeleteComment}
              onSubmitReview={handleSubmitReview}
              onNavigateToComment={(filePath, _lineStart) => {
                if (cockpitDiffSelection) {
                  onSetCockpitDiffSelection({ turnId: cockpitDiffSelection.turnId, path: filePath });
                }
              }}
              liveTerminalSessionId={liveTerminalSessionId}
            />
          ) : null}
            </section>
          </>
        ) : (
          <button
            className="cockpit-rail-show-toggle"
            onClick={onToggleRailExpanded}
            title="Show side panel"
            aria-label="Show side panel"
          >
            ◀
          </button>
        )}
      </div>
    </div>
  );
}
