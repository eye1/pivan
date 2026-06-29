import { useCallback, useMemo, useState } from "react";
import { useCockpitAutoSelect } from "../hooks/useCockpitAutoSelect";
import { useCockpitAiMessageBrowser } from "../hooks/useCockpitAiMessageBrowser";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { RootState } from "../store/store";
import {
  selectCockpitTaskPath,
  selectCockpitChecklist,
  selectCockpitTrace,
  selectCockpitFriction,
  selectCockpitPlan,
  selectCockpitSessionFiles,
} from "../store/selectors/cockpitSelectors";
import { selectPiRpcActivityLogForSession } from "../store/selectors/piRpcSelectors";
import {
  selectLiveCockpitSessionId,
  selectLivePiRpcSessionId,
  selectEditingNowPath,
} from "../store/selectors/harnessSelectors";
import {
  selectCockpitDiffSelection,
  selectCockpitFollowLatest,
} from "../store/selectors/sessionsSelectors";
import { openFile, openTaskArtifactForTask } from "../store/thunks/tabsThunks";
import {
  applyKanbanTransition,
  resumeKanbanSchedulerDispatcher,
  startKanbanSchedulerDispatcher,
} from "../store/thunks/kanbanThunks";
import {
  revealFileInProjectBrowser,
  revealTaskPathInProjectBrowser,
} from "../store/thunks/workspaceThunks";
import { cockpitDiffSelected, cockpitFollowLatestSet } from "../store/slices/sessionsSlice";
import {
  cockpitAiActivityCategoryEnabledSet,
  cockpitRailPanelSet,
  workspaceErrorSet,
} from "../store/slices/uiPrefsSlice";
import { agentDiffTabOpened } from "../store/slices/tabsSlice";
import type { OpenTab, TaskSummary } from "../types";
import { findTaskForPath, parseChecklistDocument, parseTraceDocument } from "../parsers";
import { joinPath } from "../parsers";
import { formatError } from "../lib/format";
import { deriveKanbanCards, type KanbanCard } from "../lib/kanbanBoard";
import type { KanbanStartHitlGates, KanbanStartSessionOverrides } from "../lib/kanbanScheduler";
import type { KanbanTransitionRequest } from "../lib/kanbanTransition";
import { EmptyState, MarkdownContent } from "../sharedComponents";
import {
  TaskStatusCockpitMeta,
  ChecklistStructuredPane,
} from "../components/StructuredChecklistPane";
import { TracePreviewPane } from "../components/StructuredTracePane";
import { CockpitSessionFileList } from "../components/CockpitSessionFileList";
import { ActivityEntry, PiTextBody } from "../components/PiActivityEntry";
import { CockpitDiffPane } from "../components/CockpitDiffPane";
import { workspaceRelativePath } from "../utils";
import { CockpitGeneralWidgets } from "../components/CockpitGeneralWidgets";
import { KanbanTaskDetailContent } from "../components/kanban/KanbanTaskDetailContent";
import { PiSessionHarnessDock } from "./PiSessionPanel";
import { StartTaskConfirmationDialog } from "../components/kanban/KanbanStartTaskDialog";
import { KanbanTransitionModal } from "../components/kanban/KanbanTransitionModal";
import { deriveAiSessionContext } from "../lib/aiSessionContext";
import type { AiActivityCategory, AiActivityToolCallItem } from "../lib/aiActivityBrowser";
import { resolveMarkdownLinkTarget } from "../lib/markdownLinks";
import { selectAllReposGitStatus } from "../store/selectors/gitSelectors";
import { selectCiMonitorRecordsByTaskPath } from "../store/selectors/ciMonitorSelectors";
import { piRpcHydrateActivityEntry } from "../services/piRpc";
import {
  compactHydrationFailed,
  compactHydrationStarted,
  compactHydrationSucceeded,
} from "../store/slices/piRpcSlice";

// TaskCockpitPane — main live cockpit surface.
// T129: the cockpit is a selected-task tabbed workspace. Checklist, trace,
// friction, plan, diff, and general session context live inside cockpit tabs.

const COCKPIT_TABS = [
  { id: "session", label: "Session", icon: "🤖" },
  { id: "general", label: "General", icon: "🧭" },
  { id: "checklist", label: "Checklist", icon: "📋" },
  { id: "trace", label: "Trace", icon: "🕘" },
  { id: "friction", label: "Friction", icon: "⚠️" },
  { id: "plan", label: "Plan", icon: "📝" },
  { id: "diff", label: "Diff", icon: "🔺" },
  { id: "ai", label: "AI Trace", icon: "💬" },
  { id: "details", label: "Details", icon: "ℹ️" },
] as const;

type CockpitTabId = (typeof COCKPIT_TABS)[number]["id"];

function isCockpitTabId(value: string): value is CockpitTabId {
  return COCKPIT_TABS.some((tab) => tab.id === value);
}

function makeArtifactTab(
  idPrefix: string,
  path: string | null,
  content: string | null,
  fallbackName: string,
): OpenTab | null {
  if (!path) return null;
  return {
    id: `${idPrefix}:${path}`,
    path,
    name: path.split("/").pop() ?? fallbackName,
    content: content ?? "",
    savedContent: content ?? "",
    isDirty: false,
    language: "markdown",
    isMarkdown: true,
    isImage: false,
    imageUrl: null,
    isReadOnly: true,
    kind: "task-artifact",
  };
}

export function TaskCockpitPane() {
  const dispatch = useAppDispatch();

  const cockpitTaskPath = useAppSelector(selectCockpitTaskPath);
  const workspace = useAppSelector((s: RootState) => s.workspace.summary);
  const allReposGitStatus = useAppSelector(selectAllReposGitStatus);
  const liveCockpitSessionIds = useAppSelector((s: RootState) => s.harness.piRpcSessionIds);
  const ciMonitorRecordsByTaskPath = useAppSelector(selectCiMonitorRecordsByTaskPath);
  const cockpitEntry = useMemo(
    () =>
      cockpitTaskPath && workspace ? (findTaskForPath(workspace, cockpitTaskPath) ?? null) : null,
    [cockpitTaskPath, workspace],
  );
  const cockpitKanbanCard = useMemo(
    () =>
      cockpitTaskPath && workspace
        ? (deriveKanbanCards(workspace.epics).find((card) => card.task.path === cockpitTaskPath) ??
          null)
        : null,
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

  const cockpitFriction = useAppSelector(selectCockpitFriction);
  const frictionPath = cockpitFriction.path;
  const frictionContent = cockpitFriction.content;

  const cockpitPlan = useAppSelector(selectCockpitPlan);
  const planPath = cockpitPlan.path;
  const planContent = cockpitPlan.content;

  const activeCockpitRailPanel = useAppSelector((s: RootState) => s.uiPrefs.activeCockpitRailPanel);
  const activeCockpitTab: CockpitTabId = isCockpitTabId(activeCockpitRailPanel)
    ? activeCockpitRailPanel
    : "session";
  const cockpitAiActivityEnabledCategories = useAppSelector(
    (s: RootState) => s.uiPrefs.cockpitAiActivityEnabledCategories,
  );

  const liveCockpitSessionId = useAppSelector(selectLiveCockpitSessionId);
  const livePiRpcSessionId = useAppSelector(selectLivePiRpcSessionId);
  const livePiSessionLabel = useAppSelector((s: RootState) => {
    const sid = s.harness.liveCockpitSessionId;
    if (sid === null) return null;
    return s.harness.piRpcSessionLabelByCockpitId?.[sid]?.trim() || null;
  });
  const livePiSessionPath = useAppSelector((s: RootState) => {
    const sid = s.harness.liveCockpitSessionId;
    if (sid === null) return null;
    const rpcSessionId = s.harness.piRpcSessionIdByCockpitId?.[sid];
    return rpcSessionId ? (s.piRpc.sessions[rpcSessionId]?.activeSessionPath ?? null) : null;
  });
  const editingNowPath = useAppSelector(selectEditingNowPath);
  const cockpitSessionFiles = useAppSelector(selectCockpitSessionFiles);
  const piRpcActivityLog = useAppSelector((s: RootState) =>
    selectPiRpcActivityLogForSession(s, livePiRpcSessionId),
  );
  const isLivePiRpcRunning = useAppSelector((s: RootState) =>
    livePiRpcSessionId ? (s.piRpc.sessions[livePiRpcSessionId]?.isRunning ?? false) : false,
  );

  const cockpitDiffSelection = useAppSelector(selectCockpitDiffSelection);
  const cockpitFollowLatest = useAppSelector(selectCockpitFollowLatest);

  const [isWhatsLeftExpanded, setIsWhatsLeftExpanded] = useState(false);
  const [startDialogTaskPath, setStartDialogTaskPath] = useState<string | null>(null);
  const [transitionTaskPath, setTransitionTaskPath] = useState<string | null>(null);
  const [transitionSaving, setTransitionSaving] = useState(false);
  const [transitionError, setTransitionError] = useState<string | null>(null);
  const [dispatcherSaving, setDispatcherSaving] = useState(false);
  const [dispatcherError, setDispatcherError] = useState<string | null>(null);
  const workspaceRoot = workspace?.root ?? null;
  const detailsStartDialogCard =
    startDialogTaskPath && cockpitKanbanCard?.task.path === startDialogTaskPath
      ? cockpitKanbanCard
      : null;
  const detailsTransitionCard =
    transitionTaskPath && cockpitKanbanCard?.task.path === transitionTaskPath
      ? cockpitKanbanCard
      : null;

  const checklistTab = makeArtifactTab(
    "task-cockpit-checklist",
    checklistPath,
    checklistContent,
    "checklist.md",
  );
  const traceTab = makeArtifactTab("task-cockpit-trace", tracePath, traceContent, "trace.md");
  const frictionTab = makeArtifactTab(
    "task-cockpit-friction",
    frictionPath,
    frictionContent,
    "friction.md",
  );
  const planTab = makeArtifactTab("task-cockpit-plan", planPath, planContent, "plan.md");
  const structuredChecklist = checklistTab ? parseChecklistDocument(checklistContent) : null;
  const structuredTrace = traceContent ? parseTraceDocument(traceContent) : null;
  const aiSessionContext = useMemo(
    () => deriveAiSessionContext(piRpcActivityLog),
    [piRpcActivityLog],
  );

  const handleAiActivityCategoryEnabledChange = useCallback(
    (category: AiActivityCategory, enabled: boolean) => {
      dispatch(cockpitAiActivityCategoryEnabledSet({ category, enabled }));
    },
    [dispatch],
  );

  const {
    aiActivityBrowser,
    aiActivityEnabledCategories,
    setAiActivityCategoryEnabled,
    aiMessageCounts,
    browsableAiMessages,
    selectedAiMessage,
    selectedAiMessageIsStreaming,
    selectedAiMessagePosition,
    isAiPinnedToLatest,
    isShowingLatestAiMessage,
    hasOlderAiMessage,
    hasNewerAiMessage,
    browseAiMessage,
    pinLatestAiMessage,
  } = useCockpitAiMessageBrowser({
    aiSessionContext,
    piRpcActivityLog,
    isLivePiRpcRunning,
    enabledCategories: cockpitAiActivityEnabledCategories,
    onEnabledCategoryChange: handleAiActivityCategoryEnabledChange,
  });

  useCockpitAutoSelect(liveCockpitSessionId);

  const handleReadFileOpen = useCallback(
    (path: string) => {
      void dispatch(openFile({ path, source: "project" }));
    },
    [dispatch],
  );

  const handleMarkdownLinkClick = useCallback(
    async (tabPath: string, href: string | undefined) => {
      const target = resolveMarkdownLinkTarget(tabPath, href);

      if (target.type === "external") {
        try {
          await openUrl(target.href);
          dispatch(workspaceErrorSet(null));
        } catch (error) {
          dispatch(workspaceErrorSet(formatError(error, `open URL ${target.href}`)));
        }
        return;
      }

      if (target.type === "unsupported") {
        dispatch(workspaceErrorSet(`Unsupported markdown link protocol: ${target.href}`));
        return;
      }

      if (target.type === "ignore") return;

      try {
        await dispatch(
          openFile({
            path: target.path,
            source: tabPath.endsWith("/__pi_rpc_activity__.md") ? "project" : "task-artifact",
          }),
        ).unwrap();
        dispatch(workspaceErrorSet(null));
      } catch (error) {
        dispatch(workspaceErrorSet(formatError(error, `open link ${href}`)));
      }
    },
    [dispatch],
  );

  const hydrateCompactActivityEntry = useCallback(
    (compactId: string) => {
      if (!livePiRpcSessionId) return;
      const compactEntry = piRpcActivityLog.find(
        (entry) => entry.type === "compact" && entry.id === compactId,
      );
      if (!compactEntry || compactEntry.type !== "compact" || !compactEntry.hydrateRef) return;
      dispatch(compactHydrationStarted({ sessionId: livePiRpcSessionId, compactId }));
      void piRpcHydrateActivityEntry(compactEntry.hydrateRef, compactEntry.originalType)
        .then(({ entry }) => {
          dispatch(compactHydrationSucceeded({ sessionId: livePiRpcSessionId, compactId, entry }));
        })
        .catch((error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          dispatch(
            compactHydrationFailed({ sessionId: livePiRpcSessionId, compactId, error: message }),
          );
        });
    },
    [dispatch, livePiRpcSessionId, piRpcActivityLog],
  );

  function selectDiff(selection: typeof cockpitDiffSelection) {
    if (liveCockpitSessionId !== null) {
      dispatch(cockpitDiffSelected({ sessionId: liveCockpitSessionId, selection, source: "user" }));
    }
  }

  async function startDetailsDispatcher(
    nextTask: TaskSummary,
    hitlGates: KanbanStartHitlGates,
    sessionOverrides?: KanbanStartSessionOverrides,
  ) {
    setDispatcherSaving(true);
    setDispatcherError(null);
    try {
      await dispatch(
        startKanbanSchedulerDispatcher({ task: nextTask, hitlGates, sessionOverrides }),
      ).unwrap();
      setStartDialogTaskPath(null);
    } catch (error) {
      setDispatcherError(error instanceof Error ? error.message : String(error));
    } finally {
      setDispatcherSaving(false);
    }
  }

  async function resumeDetailsDispatcher(nextTask: TaskSummary) {
    setDispatcherSaving(true);
    setDispatcherError(null);
    try {
      await dispatch(resumeKanbanSchedulerDispatcher({ task: nextTask })).unwrap();
    } catch (error) {
      setDispatcherError(error instanceof Error ? error.message : String(error));
    } finally {
      setDispatcherSaving(false);
    }
  }

  async function submitDetailsTransition(request: KanbanTransitionRequest) {
    if (!detailsTransitionCard) return;
    setTransitionSaving(true);
    setTransitionError(null);
    try {
      await dispatch(applyKanbanTransition({ task: detailsTransitionCard.task, request })).unwrap();
      setTransitionTaskPath(null);
    } catch (error) {
      setTransitionError(error instanceof Error ? error.message : String(error));
    } finally {
      setTransitionSaving(false);
    }
  }

  function renderChecklistTab() {
    if (!task || !checklistTab || !structuredChecklist) {
      return (
        <EmptyState
          title="No checklist"
          body="Select or activate a task in the live Pi session to populate the cockpit checklist."
        />
      );
    }
    if (structuredChecklist.hasStructuredSurface) {
      return (
        <ChecklistStructuredPane
          tab={checklistTab}
          document={structuredChecklist}
          isWhatsLeftExpanded={isWhatsLeftExpanded}
          onToggleWhatsLeft={() => setIsWhatsLeftExpanded((c) => !c)}
          onOpenMarkdownLink={(href) => handleMarkdownLinkClick(checklistTab.path, href)}
          mode="cockpit"
        />
      );
    }
    return (
      <div className="markdown-preview">
        <MarkdownContent
          tab={checklistTab}
          content={checklistContent}
          onOpenMarkdownLink={(href) => handleMarkdownLinkClick(checklistTab.path, href)}
        />
      </div>
    );
  }

  function renderTraceTab() {
    if (!task) {
      return (
        <EmptyState
          title="No trace"
          body="Trace history appears here once the live session is working on a task."
        />
      );
    }
    if (traceTab && structuredTrace?.hasStructuredSurface) {
      return (
        <TracePreviewPane
          tab={traceTab}
          document={structuredTrace}
          onOpenMarkdownLink={(href) => handleMarkdownLinkClick(traceTab.path, href)}
        />
      );
    }
    if (traceTab) {
      return (
        <div className="markdown-preview">
          <MarkdownContent
            tab={traceTab}
            content={traceContent ?? ""}
            onOpenMarkdownLink={(href) => handleMarkdownLinkClick(traceTab.path, href)}
          />
        </div>
      );
    }
    return (
      <EmptyState title="Trace unavailable" body="This task has no readable trace artifact yet." />
    );
  }

  function renderFrictionTab() {
    if (!task) {
      return (
        <EmptyState
          title="No friction"
          body="Friction findings appear here once the live session is associated with a task."
        />
      );
    }
    if (!frictionTab || frictionContent === null) {
      return (
        <EmptyState
          title="No friction findings"
          body="This task version has no readable friction.md artifact yet. The task-state sweep creates it only when findings are recorded."
        />
      );
    }
    return (
      <div className="markdown-preview task-cockpit-friction-preview">
        <MarkdownContent
          tab={frictionTab}
          content={frictionContent}
          onOpenMarkdownLink={(href) => handleMarkdownLinkClick(frictionTab.path, href)}
        />
      </div>
    );
  }

  function renderPlanTab() {
    if (!task) {
      return (
        <EmptyState
          title="No plan"
          body="The task plan appears here once the live session is associated with a task."
        />
      );
    }
    if (!planTab) {
      return (
        <EmptyState title="Plan unavailable" body="This task has no readable plan artifact yet." />
      );
    }
    return (
      <div className="markdown-preview task-cockpit-plan-preview">
        <MarkdownContent
          tab={planTab}
          content={planContent ?? ""}
          onOpenMarkdownLink={(href) => handleMarkdownLinkClick(planTab.path, href)}
        />
      </div>
    );
  }

  function renderTimeline() {
    return (
      <CockpitSessionFileList
        files={cockpitSessionFiles}
        selected={cockpitDiffSelection}
        onSelect={selectDiff}
        onRevealFile={(filePath) => dispatch(revealFileInProjectBrowser({ filePath }))}
        onOpenAgentDiffTab={(path, edits) => dispatch(agentDiffTabOpened({ path, edits }))}
        workspaceRoot={workspaceRoot}
      />
    );
  }

  function renderDiffPane() {
    return (
      <CockpitDiffPane
        selection={cockpitDiffSelection}
        files={cockpitSessionFiles}
        followLatest={cockpitFollowLatest}
        onFollowLatestChange={(enabled) => {
          if (liveCockpitSessionId !== null)
            dispatch(cockpitFollowLatestSet({ sessionId: liveCockpitSessionId, enabled }));
        }}
        workspaceRoot={workspaceRoot}
      />
    );
  }

  function renderAiActivityToggle(category: AiActivityCategory, label: string, count: number) {
    return (
      <label className="secondary-button compact-button task-cockpit-ai-category-toggle">
        <input
          type="checkbox"
          checked={aiActivityEnabledCategories[category]}
          onChange={(event) => setAiActivityCategoryEnabled(category, event.currentTarget.checked)}
        />
        <span>
          {label} {count}
        </span>
      </label>
    );
  }

  function renderAiActivityCategoryControls() {
    return (
      <div className="task-cockpit-ai-category-controls" aria-label="AI activity categories">
        {renderAiActivityToggle("assistant", "Assistant", aiMessageCounts.assistant)}
        {renderAiActivityToggle("thinking", "Thinking", aiMessageCounts.thinking)}
        {renderAiActivityToggle("tool", "Tool Calls", aiMessageCounts.tool)}
      </div>
    );
  }

  function renderCompactHydrationAction(
    entry: Extract<(typeof piRpcActivityLog)[number], { type: "compact" }> | undefined,
  ) {
    if (!entry?.hydrateRef || entry.hydratedEntry) return null;
    return (
      <button
        type="button"
        className="secondary-button compact-button"
        disabled={entry.hydrateStatus === "loading"}
        onClick={() => hydrateCompactActivityEntry(entry.id)}
      >
        {entry.hydrateStatus === "loading" ? "Loading original…" : "Expand original"}
      </button>
    );
  }

  function renderToolActivity(item: AiActivityToolCallItem) {
    return (
      <div className="task-cockpit-tool-call-body task-cockpit-ai-tool-call-browser">
        <div className="task-cockpit-tool-call-section">
          <strong>Input</strong>
          {item.inputEntry ? (
            <ActivityEntry
              entry={item.inputEntry}
              isStreaming={false}
              collapsed={false}
              defaultExpandedToolContent={true}
              isPendingTool={item.status === "running"}
              isRunning={isLivePiRpcRunning}
              onHydrateCompactEntry={hydrateCompactActivityEntry}
            />
          ) : item.streamingEntry ? (
            <ActivityEntry
              entry={item.streamingEntry}
              isStreaming={true}
              collapsed={false}
              defaultExpandedToolContent={true}
              isRunning={isLivePiRpcRunning}
            />
          ) : (
            <>
              <pre className="pi-entry-pre">{item.inputPreview}</pre>
              {renderCompactHydrationAction(item.inputCompactEntry)}
            </>
          )}
        </div>
        <div className="task-cockpit-tool-call-section task-cockpit-tool-call-result">
          <strong>Result</strong>
          {item.resultEntry ? (
            <ActivityEntry
              entry={item.resultEntry}
              isStreaming={false}
              collapsed={false}
              defaultExpandedToolContent={true}
              isRunning={isLivePiRpcRunning}
              onHydrateCompactEntry={hydrateCompactActivityEntry}
            />
          ) : item.resultCompactEntry ? (
            <>
              <pre className="pi-entry-pre">{item.resultPreview}</pre>
              {renderCompactHydrationAction(item.resultCompactEntry)}
            </>
          ) : (
            <span>Waiting for Pi RPC result…</span>
          )}
        </div>
      </div>
    );
  }

  function renderLatestAssistantMessage() {
    const selectedIsMessage = selectedAiMessage?.kind === "message";
    const selectedIsTool = selectedAiMessage?.kind === "tool";
    return (
      <section className="cockpit-session-widget task-cockpit-ai-message-tab-widget">
        <div className="cockpit-session-widget-header">
          <div>
            <h3>AI Trace</h3>
            <p>
              {selectedAiMessage
                ? selectedAiMessageIsStreaming
                  ? "Live preview from the current Pi response."
                  : selectedIsTool
                    ? `Browsing ${selectedAiMessage.name} tool-call activity from the live Pi session.`
                    : isShowingLatestAiMessage
                      ? selectedAiMessage.category === "assistant"
                        ? "Newest completed assistant output from the live Pi session."
                        : "Newest completed thinking output from the live Pi session."
                      : `Browsing prior ${selectedAiMessage.label.toLowerCase()} output from the live Pi session.`
                : "Assistant, thinking, or tool-call activity appears here when enabled and captured."}
            </p>
          </div>
          {aiActivityBrowser.items.length > 0 ? (
            <div className="cockpit-session-widget-count-group" aria-label="AI message counts">
              <span className="cockpit-session-widget-count">
                Assistant {aiMessageCounts.assistant}
              </span>
              <span className="cockpit-session-widget-count">
                Thinking {aiMessageCounts.thinking}
              </span>
              <span className="cockpit-session-widget-count">
                Tool Calls {aiMessageCounts.tool}
              </span>
            </div>
          ) : null}
        </div>
        {selectedAiMessage ? (
          <div className="task-cockpit-ai-message-card task-cockpit-ai-message-card-full">
            <div className="task-cockpit-ai-message-body">
              {selectedIsMessage ? (
                <div className="task-cockpit-ai-message-markdown task-cockpit-ai-message-markdown-full">
                  {selectedAiMessageIsStreaming ? (
                    <pre className="task-cockpit-ai-message-plain pi-entry-pre">
                      {selectedAiMessage.body}
                    </pre>
                  ) : (
                    <div className="task-cockpit-ai-message-rich pi-entry-markdown">
                      <PiTextBody
                        text={selectedAiMessage.body}
                        renderMarkdown={true}
                        onOpenMarkdownLink={(href) =>
                          void handleMarkdownLinkClick(
                            `${workspaceRoot ?? ""}/__pi_rpc_activity__.md`,
                            href,
                          )
                        }
                      />
                      {selectedAiMessage.compactId
                        ? renderCompactHydrationAction(
                            piRpcActivityLog.find(
                              (entry) =>
                                entry.type === "compact" &&
                                entry.id === selectedAiMessage.compactId,
                            ) as
                              | Extract<(typeof piRpcActivityLog)[number], { type: "compact" }>
                              | undefined,
                          )
                        : null}
                    </div>
                  )}
                </div>
              ) : selectedIsTool ? (
                renderToolActivity(selectedAiMessage)
              ) : null}
            </div>
            <div className="task-cockpit-ai-message-actions">
              <div className="task-cockpit-ai-message-status">
                <span>{isAiPinnedToLatest ? "Pinned to latest" : "Browsing history"}</span>
                <span>
                  {selectedIsTool ? "Activity" : "Message"} {selectedAiMessagePosition} of{" "}
                  {browsableAiMessages.length}
                </span>
                {selectedAiMessageIsStreaming ||
                selectedIsTool ||
                (selectedIsMessage && selectedAiMessage.isCompacted) ? (
                  <span>
                    {selectedAiMessageIsStreaming
                      ? "Live preview"
                      : selectedIsTool
                        ? selectedAiMessage.status
                        : "Summary retained"}
                  </span>
                ) : null}
              </div>
              <div
                className="task-cockpit-ai-message-controls task-cockpit-ai-message-controls-bottom"
                aria-label="AI activity controls"
              >
                {renderAiActivityCategoryControls()}
                <div className="task-cockpit-ai-browse-controls" aria-label="AI message browsing">
                  <button
                    type="button"
                    className="secondary-button compact-button"
                    onClick={() => browseAiMessage("older")}
                    disabled={!hasOlderAiMessage}
                    aria-label="Previous AI message"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    className="secondary-button compact-button"
                    onClick={() => browseAiMessage("newer")}
                    disabled={!hasNewerAiMessage}
                    aria-label="Next AI message"
                  >
                    Next
                  </button>
                  <button
                    type="button"
                    className="secondary-button compact-button"
                    onClick={pinLatestAiMessage}
                    disabled={isAiPinnedToLatest && isShowingLatestAiMessage}
                    aria-label="Show latest AI message"
                  >
                    Latest
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <>
            <div className="cockpit-read-files-empty">
              No activity captured for the currently enabled categories.
            </div>
            <div className="task-cockpit-ai-message-actions task-cockpit-ai-message-empty-actions">
              {renderAiActivityCategoryControls()}
            </div>
          </>
        )}
      </section>
    );
  }

  function renderSessionTab() {
    return (
      <section className="task-cockpit-session-tab" aria-label="Cockpit Session Pi Harness">
        <PiSessionHarnessDock />
      </section>
    );
  }

  function renderGeneralTab() {
    return (
      <CockpitGeneralWidgets
        piRpcActivityLog={piRpcActivityLog}
        aiSessionContext={aiSessionContext}
        workspaceRoot={workspaceRoot}
        sessionToolbar={{
          piSessionLabel: livePiSessionLabel,
          taskLabel: task ? `${task.id} — ${task.slug}` : null,
          liveCockpitSessionId,
          livePiRpcSessionId,
          sessionPath: livePiSessionPath,
        }}
        onOpenReadFile={handleReadFileOpen}
      />
    );
  }

  function renderDetailsTab() {
    if (!task) {
      return (
        <EmptyState
          title="No live task details"
          body="Details appear once the live Pi session is associated with a task."
        />
      );
    }
    if (!workspace) {
      return (
        <EmptyState
          title="Workspace summary unavailable"
          body="Refresh the workspace so the cockpit can derive the Kanban detail model."
        />
      );
    }
    if (!cockpitKanbanCard) {
      return (
        <EmptyState
          title="Task details unavailable"
          body="The live task is not present in the finalized Kanban card projection yet."
        />
      );
    }

    return (
      <div
        className="kanban-detail-rail task-cockpit-details-pane"
        aria-label="Cockpit task detail"
      >
        <KanbanTaskDetailContent
          card={cockpitKanbanCard}
          mode="cockpit"
          className="task-cockpit-details-scroll"
          onOpenArtifact={(nextTask, fileName) =>
            dispatch(openTaskArtifactForTask({ task: nextTask, fileName, source: "task-cockpit" }))
          }
          onShowTransition={(nextCard: KanbanCard) => {
            setTransitionError(null);
            setTransitionTaskPath(nextCard.task.path);
          }}
          onStartDispatcher={(nextTask) => {
            setDispatcherError(null);
            setStartDialogTaskPath(nextTask.path);
          }}
          onResumeDispatcher={(nextTask) => resumeDetailsDispatcher(nextTask)}
          dispatcherSaving={dispatcherSaving}
          dispatcherError={dispatcherError}
          allReposGitStatus={allReposGitStatus}
          liveCockpitSessionIds={liveCockpitSessionIds}
          ciMonitorRecord={ciMonitorRecordsByTaskPath[cockpitKanbanCard.task.path]}
        />
      </div>
    );
  }

  function renderDiffTab() {
    return (
      <div className="task-cockpit-split-tab task-cockpit-diff-tab">
        <section className="task-cockpit-column task-cockpit-timeline-column">
          {renderTimeline()}
        </section>
        <section className="task-cockpit-column task-cockpit-diff-column">
          {renderDiffPane()}
        </section>
      </div>
    );
  }

  function renderActiveTab() {
    switch (activeCockpitTab) {
      case "session":
        return renderSessionTab();
      case "checklist":
        return renderChecklistTab();
      case "trace":
        return renderTraceTab();
      case "friction":
        return renderFrictionTab();
      case "plan":
        return renderPlanTab();
      case "diff":
        return renderDiffTab();
      case "ai":
        return renderLatestAssistantMessage();
      case "details":
        return renderDetailsTab();
      case "general":
      default:
        return renderGeneralTab();
    }
  }

  const diffFileCount = cockpitSessionFiles.length;
  const activeArtifact =
    activeCockpitTab === "checklist"
      ? { task, fileName: "checklist.md", enabled: Boolean(task) }
      : activeCockpitTab === "trace"
        ? { task, fileName: "trace.md", enabled: Boolean(task?.latestVersion) }
        : activeCockpitTab === "friction" && frictionContent !== null
          ? { task, fileName: "friction.md", enabled: Boolean(task?.latestVersion) }
          : activeCockpitTab === "plan"
            ? { task, fileName: "plan.md", enabled: Boolean(task?.latestVersion) }
            : null;

  return (
    <div className="task-cockpit-surface task-cockpit-pane">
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
          {activeArtifact?.task ? (
            <button
              className="secondary-button compact-button"
              onClick={() =>
                activeArtifact.task &&
                dispatch(
                  openTaskArtifactForTask({
                    task: activeArtifact.task,
                    fileName: activeArtifact.fileName,
                    source: "task-cockpit",
                  }),
                )
              }
              disabled={!activeArtifact.enabled}
            >
              Open raw {activeArtifact.fileName}
            </button>
          ) : null}
          <button
            className="secondary-button compact-button"
            onClick={() => {
              if (task?.latestVersion) {
                dispatch(
                  openFile({ path: joinPath(task.path, task.latestVersion), source: "project" }),
                );
              }
            }}
            disabled={!task?.latestVersion}
            title="Open task version folder"
          >
            📁 Folder
          </button>
          <button
            className="secondary-button compact-button"
            onClick={() => {
              if (cockpitTaskPath)
                dispatch(revealTaskPathInProjectBrowser({ taskPath: cockpitTaskPath }));
            }}
            disabled={!task}
          >
            Reveal
          </button>
        </div>
      </section>

      <nav className="task-cockpit-tabs" aria-label="Cockpit task tabs">
        {COCKPIT_TABS.map((tab) => {
          const badge = tab.id === "diff" && diffFileCount > 0 ? String(diffFileCount) : null;
          return (
            <button
              key={tab.id}
              type="button"
              className={`task-cockpit-tab${activeCockpitTab === tab.id ? " active" : ""}`}
              onClick={() => dispatch(cockpitRailPanelSet(tab.id))}
              aria-pressed={activeCockpitTab === tab.id}
            >
              <span aria-hidden="true">{tab.icon}</span>
              <span>{tab.label}</span>
              {badge ? <span className="task-cockpit-tab-badge">{badge}</span> : null}
            </button>
          );
        })}
      </nav>

      <section className={`task-cockpit-tab-panel tab-${activeCockpitTab}`}>
        {renderActiveTab()}
      </section>

      {detailsStartDialogCard ? (
        <StartTaskConfirmationDialog
          key={detailsStartDialogCard.task.path}
          task={detailsStartDialogCard.task}
          saving={dispatcherSaving}
          error={dispatcherError}
          onCancel={() => setStartDialogTaskPath(null)}
          onStart={(gates, sessionOverrides) =>
            void startDetailsDispatcher(detailsStartDialogCard.task, gates, sessionOverrides)
          }
        />
      ) : null}
      {detailsTransitionCard ? (
        <KanbanTransitionModal
          card={detailsTransitionCard}
          saving={transitionSaving}
          error={transitionError}
          onCancel={() => setTransitionTaskPath(null)}
          onSubmit={(request) => void submitDetailsTransition(request)}
        />
      ) : null}
    </div>
  );
}
