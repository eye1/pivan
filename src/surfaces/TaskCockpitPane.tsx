import { useCallback, useMemo, useRef, useState } from "react";
import { useCockpitAutoSelect } from "../hooks/useCockpitAutoSelect";
import { addReviewComment } from "../store/thunks/reviewThunks";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { RootState } from "../store/store";
import {
  selectCockpitTaskPath,
  selectCockpitChecklist,
  selectCockpitTrace,
} from "../store/selectors/cockpitSelectors";
import {
  selectLiveTerminalSessionId,
  selectEditingNowPath,
  selectTurns,
} from "../store/selectors/harnessSelectors";
import {
  selectCockpitDiffSelection,
  selectLiveDiffEnabled,
  selectCommentsForLiveSession,
  selectOverallByTurnForLiveSession,
} from "../store/selectors/sessionsSelectors";
import { selectCockpitRailWidth } from "../store/selectors/uiPrefsSelectors";
import { openTaskArtifactForTask } from "../store/thunks/tabsThunks";
import { persistAutoCommitPref } from "../store/thunks/autocommitThunks";
import {
  revealFileInProjectBrowser,
  revealTaskPathInProjectBrowser,
} from "../store/thunks/workspaceThunks";
import {
  cockpitDiffSelected,
  liveDiffToggled,
  reviewCommentUpdated,
  reviewCommentDeleted,
  turnCommentsCleared,
  overallCommentSet,
} from "../store/slices/sessionsSlice";
import {
  cockpitRailExpandedSet,
  cockpitRailPanelSet,
  cockpitRailWidthChanged,
  workspaceErrorSet,
} from "../store/slices/uiPrefsSlice";
import { agentDiffTabOpened } from "../store/slices/tabsSlice";
import type { OpenTab, ReviewComment, TaskSummary } from "../types";
import {
  clamp,
  findTaskForPath,
  isExternalUrl,
  parseChecklistDocument,
  parseTraceDocument,
  resolveMarkdownPath,
} from "../parsers";
import { formatError } from "../lib/formatError";
import { EmptyState, MarkdownContent } from "../sharedComponents";
import {
  TaskStatusCockpitMeta,
  ChecklistStructuredPane,
} from "../components/StructuredChecklistPane";
import { TracePreviewPane } from "../components/StructuredTracePane";
import { CockpitTurnTimeline } from "../components/CockpitTurnTimeline";
import { getVisibleTurns } from "../lib/cockpitTurnHelpers";
import { CockpitDiffPane } from "../components/CockpitDiffPane";
import { ReviewPanel } from "../components/ReviewPanel";
import { workspaceRelativePath } from "../utils";
import { terminalWrite } from "../services/terminal";
import { formatReviewMessage } from "../lib/reviewSubmission";

// TaskCockpitPane — main live cockpit surface.
// After T063.3: consumes Redux directly via useAppSelector/useAppDispatch.
// Only isWhatsLeftExpanded is local component state; everything else is Redux.

export function TaskCockpitPane() {
  const dispatch = useAppDispatch();

  // --- Cockpit task data ---
  const cockpitTaskPath = useAppSelector(selectCockpitTaskPath);
  const workspace = useAppSelector((s: RootState) => s.workspace.summary);
  const cockpitEntry = useMemo(
    () =>
      cockpitTaskPath && workspace ? (findTaskForPath(workspace, cockpitTaskPath) ?? null) : null,
    [cockpitTaskPath, workspace],
  );
  const task: TaskSummary | null = cockpitEntry?.task ?? null;
  const epic = cockpitEntry?.epic ?? null;

  const cockpitChecklist = useAppSelector(selectCockpitChecklist);
  const checklistPath = cockpitChecklist.path;
  const checklistContent = cockpitChecklist.content;

  const cockpitTrace = useAppSelector(selectCockpitTrace);
  const tracePath = cockpitTrace.path;
  const traceContent = cockpitTrace.content;

  // --- Cockpit rail UI ---
  const isCockpitRailExpanded = useAppSelector((s: RootState) => s.uiPrefs.isCockpitRailExpanded);
  const activeCockpitRailPanel = useAppSelector((s: RootState) => s.uiPrefs.activeCockpitRailPanel);
  const cockpitRailWidth = useAppSelector(selectCockpitRailWidth);

  // --- Agent / harness ---
  const liveTerminalSessionId = useAppSelector(selectLiveTerminalSessionId);
  const editingNowPath = useAppSelector(selectEditingNowPath);
  const turns = useAppSelector(selectTurns);
  const sessionStatuses = useAppSelector((s: RootState) => s.harness.sessionStatuses);

  // --- Agent status (computed) ---
  const liveAgentStatus =
    liveTerminalSessionId !== null
      ? (sessionStatuses[liveTerminalSessionId] ?? "unknown")
      : "unknown";
  const liveDiffAvailable = liveTerminalSessionId !== null;

  // --- Auto commit ---
  const autoCommitEnabled = useAppSelector((s: RootState) => s.uiPrefs.autoCommitEnabled);

  // --- Cockpit diff + sessions ---
  const liveDiffEnabled = useAppSelector(selectLiveDiffEnabled);
  const cockpitDiffSelection = useAppSelector(selectCockpitDiffSelection);
  const commentsForLiveSession = useAppSelector(selectCommentsForLiveSession);
  const overallByTurnForLiveSession = useAppSelector(selectOverallByTurnForLiveSession);

  // --- Computed review helpers ---
  const commentsForSelectedTurn = useCallback(
    (turnId: string | null): ReviewComment[] => {
      if (!turnId) return [];
      return commentsForLiveSession.filter((c) => c.turnId === turnId);
    },
    [commentsForLiveSession],
  );

  const overallForTurn = useCallback(
    (turnId: string | null): string => {
      if (!turnId) return "";
      return overallByTurnForLiveSession[turnId] ?? "";
    },
    [overallByTurnForLiveSession],
  );

  const handleSetOverallForTurn = useCallback(
    (turnId: string | null, body: string) => {
      if (turnId && liveTerminalSessionId !== null) {
        dispatch(overallCommentSet({ sessionId: liveTerminalSessionId, turnId, body }));
      }
    },
    [dispatch, liveTerminalSessionId],
  );

  // --- Markdown navigation ---
  const handleMarkdownLinkClick = useCallback(
    async (tabPath: string, href: string | undefined) => {
      if (!href) return;
      if (isExternalUrl(href)) {
        try {
          await openUrl(href);
          dispatch(workspaceErrorSet(null));
        } catch (error) {
          dispatch(workspaceErrorSet(formatError(error, `open URL ${href}`)));
        }
        return;
      }
      const resolvedPath = resolveMarkdownPath(tabPath, href);
      if (!resolvedPath || resolvedPath.startsWith("#")) return;
      try {
        await dispatch(openTaskArtifactForTask({ task: task!, fileName: resolvedPath })).unwrap();
        dispatch(workspaceErrorSet(null));
      } catch (error) {
        dispatch(workspaceErrorSet(formatError(error, `open link ${href}`)));
      }
    },
    [dispatch, task],
  );

  // --- isWhatsLeftExpanded — local component state (moved from App.tsx) ---
  const [isWhatsLeftExpanded, setIsWhatsLeftExpanded] = useState(false);

  // ---
  // Existing cockpit logic (unchanged)
  // ---

  const workspaceRoot = workspace?.root ?? null;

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
  // T065 — cockpit diff auto-select policy extracted to selector + hook
  useCockpitAutoSelect(liveTerminalSessionId);

  // Submit review handler — targets the turn's original terminal session
  const handleSubmitReview = useCallback(
    async (overallBody: string) => {
      const turnId = cockpitDiffSelection?.turnId;
      if (!turnId) return;

      const turnComments = commentsForSelectedTurn(turnId);
      const turn = turns.find((t) => t.turnId === turnId);
      if (!turn) return;

      const targetSessionId = turn.guiTerminalSessionId;
      const formatted = formatReviewMessage(turn, turnComments, workspaceRoot ?? "", overallBody);

      try {
        await terminalWrite(targetSessionId, formatted);
        if (liveTerminalSessionId !== null)
          dispatch(turnCommentsCleared({ sessionId: liveTerminalSessionId, turnId }));
      } catch {
        // submission error handled by caller
      }
    },
    [
      cockpitDiffSelection,
      commentsForSelectedTurn,
      turns,
      workspaceRoot,
      liveTerminalSessionId,
      dispatch,
    ],
  );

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
      dispatch(cockpitRailWidthChanged(clamp(startWidth - (e.clientX - startX), 180, 600)));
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
            <div className="task-cockpit-title">
              {task ? `${task.id} — ${task.slug}` : "No live task"}
            </div>
            {task ? <TaskStatusCockpitMeta task={task} /> : null}
          </div>
          {editingNowPath ? (
            <div className="task-cockpit-live-row">
              <span className="agent-activity-dot pulsing" />
              <button
                className="agent-activity-file-link"
                onClick={() => dispatch(revealFileInProjectBrowser({ filePath: editingNowPath }))}
              >
                {workspaceRelativePath(editingNowPath, workspaceRoot)}
              </button>
            </div>
          ) : null}
        </div>
        <div className="task-cockpit-actions">
          <div className="session-control-cluster">
            <span className="session-control-cluster-label">Session</span>
            <div className="session-control-cluster-buttons">
              <button
                className={
                  liveDiffEnabled
                    ? "secondary-button compact-button status-toggle-button active-toggle"
                    : "secondary-button compact-button status-toggle-button off"
                }
                onClick={() => {
                  if (liveTerminalSessionId !== null)
                    dispatch(liveDiffToggled(liveTerminalSessionId));
                }}
                disabled={!liveDiffAvailable}
                title={
                  !liveDiffAvailable
                    ? "Select a live terminal session first"
                    : liveDiffEnabled
                      ? "Auto-follow diffs on"
                      : "Auto-follow diffs off"
                }
              >
                <span
                  className={
                    liveDiffEnabled ? "session-control-icon on" : "session-control-icon off"
                  }
                >
                  {liveDiffEnabled ? "●" : "○"}
                </span>
                Auto-follow diffs
              </button>
              <button
                className={
                  autoCommitEnabled
                    ? "secondary-button compact-button status-toggle-button active-toggle"
                    : "secondary-button compact-button status-toggle-button off"
                }
                onClick={() => dispatch(persistAutoCommitPref(!autoCommitEnabled))}
                title={autoCommitEnabled ? "Auto-commit on" : "Auto-commit off"}
              >
                <span
                  className={
                    autoCommitEnabled ? "session-control-icon on" : "session-control-icon off"
                  }
                >
                  {autoCommitEnabled ? "●" : "○"}
                </span>
                Auto-commit
              </button>
              {liveAgentStatus === "awaiting-input" ? (
                <span className="approval-needed-chip">Approval/input needed</span>
              ) : null}
            </div>
          </div>
          <button
            className="secondary-button compact-button"
            onClick={() =>
              task && dispatch(openTaskArtifactForTask({ task, fileName: "checklist.md" }))
            }
            disabled={!task}
          >
            📋 Checklist
          </button>
          <button
            className="secondary-button compact-button"
            onClick={() =>
              task &&
              task.latestVersion &&
              dispatch(openTaskArtifactForTask({ task, fileName: "plan.md" }))
            }
            disabled={!task?.latestVersion}
          >
            📝 Plan
          </button>
          <button
            className="secondary-button compact-button"
            onClick={() =>
              task &&
              task.latestVersion &&
              dispatch(openTaskArtifactForTask({ task, fileName: "trace.md" }))
            }
            disabled={!task?.latestVersion}
          >
            🕘 Trace
          </button>
          <button
            className="secondary-button compact-button"
            onClick={() => {
              if (cockpitTaskPath)
                dispatch(revealTaskPathInProjectBrowser({ taskPath: cockpitTaskPath }));
            }}
            disabled={!task}
          >
            📁 Reveal
          </button>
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
            onSelect={(selection) => {
              if (liveTerminalSessionId !== null)
                dispatch(cockpitDiffSelected({ sessionId: liveTerminalSessionId, selection }));
            }}
            onRevealFile={(filePath) => dispatch(revealFileInProjectBrowser({ filePath }))}
            onOpenAgentDiffTab={(path, edits) => dispatch(agentDiffTabOpened({ path, edits }))}
          />
        </section>

        <section className="task-cockpit-column task-cockpit-diff-column">
          <CockpitDiffPane
            selection={cockpitDiffSelection}
            turns={visibleTurns}
            onAddComment={(params) => {
              if (liveTerminalSessionId !== null)
                dispatch(addReviewComment({ sessionId: liveTerminalSessionId, ...params }));
            }}
            onUpdateComment={(id, body) => {
              if (liveTerminalSessionId !== null)
                dispatch(reviewCommentUpdated({ sessionId: liveTerminalSessionId, id, body }));
            }}
            onDeleteComment={(id) => {
              if (liveTerminalSessionId !== null)
                dispatch(reviewCommentDeleted({ sessionId: liveTerminalSessionId, id }));
            }}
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
                onClick={(e) => {
                  e.stopPropagation();
                  dispatch(cockpitRailExpandedSet(false));
                }}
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
                      onClick={() => {
                        dispatch(cockpitRailPanelSet("checklist"));
                        dispatch(cockpitRailExpandedSet(true));
                      }}
                      title="Checklist"
                    >
                      📋 Checklist
                    </button>
                    <button
                      type="button"
                      className={`secondary-button compact-button${activeCockpitRailPanel === "trace" ? " active-toggle" : ""}`}
                      onClick={() => {
                        dispatch(cockpitRailPanelSet("trace"));
                        dispatch(cockpitRailExpandedSet(true));
                      }}
                      title="Trace"
                    >
                      🕘 Trace
                    </button>
                    <button
                      type="button"
                      className={`secondary-button compact-button${activeCockpitRailPanel === "review" ? " active-toggle" : ""}`}
                      onClick={() => {
                        dispatch(cockpitRailPanelSet("review"));
                        dispatch(cockpitRailExpandedSet(true));
                      }}
                      title="Review"
                    >
                      💬 Review
                    </button>
                  </div>
                ) : null}
              </div>

              {isCockpitRailExpanded && activeCockpitRailPanel === "checklist" ? (
                !task || !checklistTab || !structuredChecklist ? (
                  <EmptyState
                    title="No live task"
                    body="Select or activate a task in the live terminal session to populate the cockpit."
                  />
                ) : structuredChecklist.hasStructuredSurface ? (
                  <ChecklistStructuredPane
                    tab={checklistTab}
                    document={structuredChecklist}
                    isWhatsLeftExpanded={isWhatsLeftExpanded}
                    onToggleWhatsLeft={() => setIsWhatsLeftExpanded((c) => !c)}
                    onOpenMarkdownLink={(href) => handleMarkdownLinkClick(checklistTab.path, href)}
                    mode="cockpit"
                  />
                ) : (
                  <div className="markdown-preview">
                    <MarkdownContent
                      tab={checklistTab}
                      content={checklistContent}
                      onOpenMarkdownLink={(href) =>
                        handleMarkdownLinkClick(checklistTab.path, href)
                      }
                    />
                  </div>
                )
              ) : null}

              {isCockpitRailExpanded && activeCockpitRailPanel === "trace" ? (
                <section className="task-cockpit-trace-drawer">
                  {!task ? (
                    <EmptyState
                      title="No live trace"
                      body="Trace history appears here once the live session is working on a task."
                    />
                  ) : traceTab && structuredTrace?.hasStructuredSurface ? (
                    <TracePreviewPane
                      tab={traceTab}
                      document={structuredTrace}
                      onOpenMarkdownLink={(href) => handleMarkdownLinkClick(tracePath!, href)}
                    />
                  ) : traceTab ? (
                    <div className="markdown-preview">
                      <MarkdownContent
                        tab={traceTab}
                        content={traceContent ?? ""}
                        onOpenMarkdownLink={(href) => handleMarkdownLinkClick(tracePath!, href)}
                      />
                    </div>
                  ) : (
                    <EmptyState
                      title="Trace unavailable"
                      body="This task has no readable trace artifact yet."
                    />
                  )}
                </section>
              ) : null}

              {isCockpitRailExpanded && activeCockpitRailPanel === "review" ? (
                <ReviewPanel
                  comments={
                    cockpitDiffSelection ? commentsForSelectedTurn(cockpitDiffSelection.turnId) : []
                  }
                  turns={visibleTurns}
                  cockpitDiffSelection={cockpitDiffSelection}
                  overallBody={overallForTurn(cockpitDiffSelection?.turnId ?? null)}
                  onSetOverallBody={(body) =>
                    handleSetOverallForTurn(cockpitDiffSelection?.turnId ?? null, body)
                  }
                  onUpdateComment={(id, body) => {
                    if (liveTerminalSessionId !== null)
                      dispatch(
                        reviewCommentUpdated({ sessionId: liveTerminalSessionId, id, body }),
                      );
                  }}
                  onDeleteComment={(id) => {
                    if (liveTerminalSessionId !== null)
                      dispatch(reviewCommentDeleted({ sessionId: liveTerminalSessionId, id }));
                  }}
                  onSubmitReview={handleSubmitReview}
                  onNavigateToComment={(filePath, _lineStart) => {
                    if (cockpitDiffSelection && liveTerminalSessionId !== null) {
                      dispatch(
                        cockpitDiffSelected({
                          sessionId: liveTerminalSessionId,
                          selection: { turnId: cockpitDiffSelection.turnId, path: filePath },
                        }),
                      );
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
            onClick={() => dispatch(cockpitRailExpandedSet(true))}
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
