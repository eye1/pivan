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
  selectLiveSessionCounters,
  selectLiveSessionReadFiles,
} from "../store/selectors/piRpcSelectors";
import {
  selectLiveCockpitSessionId,
  selectLivePiRpcSessionId,
  selectEditingNowPath,
  selectTurns,
} from "../store/selectors/harnessSelectors";
import {
  selectCockpitDiffSelection,
  selectCockpitFollowLatest,
  selectCommentsForLiveSession,
  selectOverallByTurnForLiveSession,
} from "../store/selectors/sessionsSelectors";
import { selectCockpitRailWidth } from "../store/selectors/uiPrefsSelectors";
import { openFile, openTaskArtifactForTask } from "../store/thunks/tabsThunks";
import {
  revealFileInProjectBrowser,
  revealTaskPathInProjectBrowser,
} from "../store/thunks/workspaceThunks";
import {
  cockpitDiffSelected,
  cockpitFollowLatestSet,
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
  findTaskForPath,
  isExternalUrl,
  parseChecklistDocument,
  parseTraceDocument,
  resolveMarkdownPath,
} from "../parsers";
import { clamp } from "../lib/format";
import { withGlobalDrag } from "../lib/editor";
import { formatError } from "../lib/format";
import { EmptyState, MarkdownContent } from "../sharedComponents";
import {
  TaskStatusCockpitMeta,
  ChecklistStructuredPane,
} from "../components/StructuredChecklistPane";
import { TracePreviewPane } from "../components/StructuredTracePane";
import { CockpitTurnTimeline } from "../components/CockpitTurnTimeline";
import { getVisibleTurns } from "../lib/cockpit";
import { CockpitDiffPane } from "../components/CockpitDiffPane";
import { ReviewPanel } from "../components/ReviewPanel";
import {
  CockpitReadFilesWidget,
  CockpitSessionCounters,
} from "../components/CockpitSessionWidgets";
import { workspaceRelativePath } from "../utils";
import { piRpcSendInput } from "../services/piRpc";
import { formatReviewMessage } from "../lib/review";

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
  const liveCockpitSessionId = useAppSelector(selectLiveCockpitSessionId);
  const livePiRpcSessionId = useAppSelector(selectLivePiRpcSessionId);
  const editingNowPath = useAppSelector(selectEditingNowPath);
  const turns = useAppSelector(selectTurns);
  const sessionReadFiles = useAppSelector(selectLiveSessionReadFiles);
  const sessionCounters = useAppSelector(selectLiveSessionCounters);

  // --- Auto-commit and auto-open toggles moved to Sidebar files section header (T092) ---

  // --- Cockpit diff + sessions ---
  const cockpitDiffSelection = useAppSelector(selectCockpitDiffSelection);
  const cockpitFollowLatest = useAppSelector(selectCockpitFollowLatest);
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
      if (turnId && liveCockpitSessionId !== null) {
        dispatch(overallCommentSet({ sessionId: liveCockpitSessionId, turnId, body }));
      }
    },
    [dispatch, liveCockpitSessionId],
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
  useCockpitAutoSelect(liveCockpitSessionId);

  // Submit review handler — sends review feedback to the live Pi RPC session.
  const handleSubmitReview = useCallback(
    async (overallBody: string) => {
      const turnId = cockpitDiffSelection?.turnId;
      if (!turnId || !livePiRpcSessionId) return;

      const turnComments = commentsForSelectedTurn(turnId);
      const turn = turns.find((t) => t.turnId === turnId);
      if (!turn) return;

      const formatted = formatReviewMessage(turn, turnComments, workspaceRoot ?? "", overallBody);

      try {
        await piRpcSendInput(livePiRpcSessionId, formatted);
        if (liveCockpitSessionId !== null)
          dispatch(turnCommentsCleared({ sessionId: liveCockpitSessionId, turnId }));
      } catch (error) {
        dispatch(workspaceErrorSet(formatError(error, "submit review to Pi")));
      }
    },
    [
      cockpitDiffSelection,
      livePiRpcSessionId,
      commentsForSelectedTurn,
      turns,
      workspaceRoot,
      liveCockpitSessionId,
      dispatch,
    ],
  );

  // Rail panel drag resize
  const railResizeRef = useRef<HTMLDivElement | null>(null);

  function startRailResize(event: React.MouseEvent<HTMLDivElement>) {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = cockpitRailWidth;
    withGlobalDrag("col-resize", (e: MouseEvent) => {
      dispatch(cockpitRailWidthChanged(clamp(startWidth - (e.clientX - startX), 180, 600)));
    });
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
        <section className="task-cockpit-session-widgets">
          <CockpitSessionCounters counters={sessionCounters} />
          <CockpitReadFilesWidget
            files={sessionReadFiles}
            onOpenFile={(path) => dispatch(openFile({ path, source: "project" }))}
            onRevealFile={(path) => dispatch(revealFileInProjectBrowser({ filePath: path }))}
            onCopyPath={(path) => void navigator.clipboard?.writeText(path)}
          />
        </section>

        <section className="task-cockpit-column task-cockpit-timeline-column">
          <CockpitTurnTimeline
            turns={visibleTurns}
            selected={cockpitDiffSelection}
            onSelect={(selection) => {
              if (liveCockpitSessionId !== null)
                dispatch(
                  cockpitDiffSelected({
                    sessionId: liveCockpitSessionId,
                    selection,
                    source: "user",
                  }),
                );
            }}
            onRevealFile={(filePath) => dispatch(revealFileInProjectBrowser({ filePath }))}
            onOpenAgentDiffTab={(path, edits) => dispatch(agentDiffTabOpened({ path, edits }))}
            workspaceRoot={workspaceRoot}
          />
        </section>

        <section className="task-cockpit-column task-cockpit-diff-column">
          <CockpitDiffPane
            selection={cockpitDiffSelection}
            turns={visibleTurns}
            onAddComment={(params) => {
              if (liveCockpitSessionId !== null)
                dispatch(addReviewComment({ sessionId: liveCockpitSessionId, ...params }));
            }}
            onUpdateComment={(id, body) => {
              if (liveCockpitSessionId !== null)
                dispatch(reviewCommentUpdated({ sessionId: liveCockpitSessionId, id, body }));
            }}
            onDeleteComment={(id) => {
              if (liveCockpitSessionId !== null)
                dispatch(reviewCommentDeleted({ sessionId: liveCockpitSessionId, id }));
            }}
            followLatest={cockpitFollowLatest}
            onFollowLatestChange={(enabled) => {
              if (liveCockpitSessionId !== null)
                dispatch(cockpitFollowLatestSet({ sessionId: liveCockpitSessionId, enabled }));
            }}
            workspaceRoot={workspaceRoot}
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
                    body="Select or activate a task in the live Pi session to populate the cockpit."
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
                    if (liveCockpitSessionId !== null)
                      dispatch(reviewCommentUpdated({ sessionId: liveCockpitSessionId, id, body }));
                  }}
                  onDeleteComment={(id) => {
                    if (liveCockpitSessionId !== null)
                      dispatch(reviewCommentDeleted({ sessionId: liveCockpitSessionId, id }));
                  }}
                  onSubmitReview={handleSubmitReview}
                  onNavigateToComment={(filePath, _lineStart) => {
                    if (cockpitDiffSelection && liveCockpitSessionId !== null) {
                      dispatch(
                        cockpitDiffSelected({
                          sessionId: liveCockpitSessionId,
                          selection: { turnId: cockpitDiffSelection.turnId, path: filePath },
                          source: "user",
                        }),
                      );
                    }
                  }}
                  liveCockpitSessionId={liveCockpitSessionId}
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
