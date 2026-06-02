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
  selectCockpitPlan,
} from "../store/selectors/cockpitSelectors";
import {
  selectLiveSessionReadFiles,
  selectPiRpcActivityLogForSession,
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
import { userInputSent, type PiRpcActivityEntry } from "../store/slices/piRpcSlice";
import { agentDiffTabOpened, aiMessageTabOpened } from "../store/slices/tabsSlice";
import type { OpenTab, ReviewComment, TaskSummary } from "../types";
import {
  findTaskForPath,
  isExternalUrl,
  parseChecklistDocument,
  parseTraceDocument,
  resolveMarkdownPath,
} from "../parsers";
import { joinPath } from "../parsers";
import { clamp, formatError } from "../lib/format";
import { withGlobalDrag } from "../lib/editor";
import { EmptyState, MarkdownContent } from "../sharedComponents";
import {
  TaskStatusCockpitMeta,
  ChecklistStructuredPane,
} from "../components/StructuredChecklistPane";
import { TracePreviewPane } from "../components/StructuredTracePane";
import { CockpitTurnTimeline } from "../components/CockpitTurnTimeline";
import { getAllTurnFiles, getTurnFiles, getVisibleTurns } from "../lib/cockpit";
import { CockpitDiffPane } from "../components/CockpitDiffPane";
import { ReviewPanel } from "../components/ReviewPanel";
import { CockpitReadFilesWidget } from "../components/CockpitSessionWidgets";
import { LazyActivityDetails } from "../components/LazyActivityDetails";
import { workspaceRelativePath } from "../utils";
import { piRpcSendInput } from "../services/piRpc";
import { deriveAiSessionContext, type AiSessionMessage } from "../lib/aiSessionContext";
import { formatReviewMessage } from "../lib/review";

// TaskCockpitPane — main live cockpit surface.
// T129: the cockpit is a selected-task tabbed workspace. Checklist, trace,
// plan, diff, general session context, and review live inside cockpit tabs.
// Review keeps the only cockpit-side collapsible rail.

const COCKPIT_TABS = [
  { id: "general", label: "General", icon: "⌁" },
  { id: "checklist", label: "Checklist", icon: "📋" },
  { id: "trace", label: "Trace", icon: "🕘" },
  { id: "plan", label: "Plan", icon: "📝" },
  { id: "diff", label: "Diff", icon: "Δ" },
  { id: "review", label: "Review", icon: "💬" },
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

function fileActivitySummary(turns: ReturnType<typeof getVisibleTurns>) {
  const byPath = new Map<string, { path: string; edits: number; latestTs: number }>();
  for (const turn of turns) {
    for (const file of getAllTurnFiles(turn)) {
      const current = byPath.get(file.path) ?? { path: file.path, edits: 0, latestTs: 0 };
      current.edits += file.edits.length;
      current.latestTs = Math.max(current.latestTs, turn.endedTs ?? turn.startedTs);
      byPath.set(file.path, current);
    }
  }
  return [...byPath.values()].sort((left, right) => right.latestTs - left.latestTs);
}

type CockpitToolCallEntry = {
  id: string;
  name: string;
  input: unknown;
  ts: number;
  result: Extract<PiRpcActivityEntry, { type: "tool-result" }> | null;
};

function toolInputPath(input: unknown): string | null {
  const raw = input as Record<string, unknown> | undefined;
  const path = raw?.file_path ?? raw?.path;
  return typeof path === "string" && path ? path : null;
}

function toolInputSummary(name: string, input: unknown): string {
  const raw = input as Record<string, unknown> | undefined;
  const path = toolInputPath(input);
  if (path) return path;
  const command = raw?.command;
  if (typeof command === "string" && command) return command;
  if (name === "bash") return "shell command";
  try {
    const json = JSON.stringify(input ?? {});
    return json.length > 120 ? `${json.slice(0, 120)}…` : json;
  } catch {
    return "tool input";
  }
}

function formatToolInput(input: unknown): string {
  try {
    return JSON.stringify(input ?? {}, null, 2);
  } catch {
    return String(input ?? "");
  }
}

const FILE_ACTIVITY_TOOL_NAMES = new Set(["read", "edit", "write"]);

function isGeneralToolCall(entry: Extract<PiRpcActivityEntry, { type: "tool-use" }>): boolean {
  return !FILE_ACTIVITY_TOOL_NAMES.has(entry.name.toLowerCase());
}

function buildCockpitToolCallEntries(log: PiRpcActivityEntry[]): CockpitToolCallEntry[] {
  const resultsByToolId = new Map<string, Extract<PiRpcActivityEntry, { type: "tool-result" }>>();
  for (const entry of log) {
    if (entry.type === "tool-result") resultsByToolId.set(entry.toolUseId, entry);
  }
  return log
    .filter(
      (entry): entry is Extract<PiRpcActivityEntry, { type: "tool-use" }> =>
        entry.type === "tool-use" && isGeneralToolCall(entry),
    )
    .map((entry) => ({
      id: entry.id,
      name: entry.name,
      input: entry.input,
      ts: entry.ts,
      result: resultsByToolId.get(entry.id) ?? null,
    }))
    .sort((left, right) => right.ts - left.ts);
}

function CockpitToolCallBody({ call }: { call: CockpitToolCallEntry }) {
  return (
    <div className="task-cockpit-tool-call-body">
      <pre>{formatToolInput(call.input)}</pre>
      {call.result ? (
        <div className="task-cockpit-tool-call-result">
          <strong>Result</strong>
          <span>{call.result.resultMeta ?? call.result.content ?? "completed"}</span>
        </div>
      ) : null}
    </div>
  );
}

function truncatePreview(text: string, maxChars = 560): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars).trimEnd()}…`;
}

export function TaskCockpitPane() {
  const dispatch = useAppDispatch();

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

  const cockpitPlan = useAppSelector(selectCockpitPlan);
  const planPath = cockpitPlan.path;
  const planContent = cockpitPlan.content;

  const isReviewRailExpanded = useAppSelector((s: RootState) => s.uiPrefs.isCockpitRailExpanded);
  const activeCockpitRailPanel = useAppSelector((s: RootState) => s.uiPrefs.activeCockpitRailPanel);
  const activeCockpitTab: CockpitTabId = isCockpitTabId(activeCockpitRailPanel)
    ? activeCockpitRailPanel
    : "general";
  const cockpitRailWidth = useAppSelector(selectCockpitRailWidth);

  const liveCockpitSessionId = useAppSelector(selectLiveCockpitSessionId);
  const livePiRpcSessionId = useAppSelector(selectLivePiRpcSessionId);
  const editingNowPath = useAppSelector(selectEditingNowPath);
  const turns = useAppSelector(selectTurns);
  const sessionReadFiles = useAppSelector(selectLiveSessionReadFiles);
  const piRpcActivityLog = useAppSelector((s: RootState) =>
    selectPiRpcActivityLogForSession(s, livePiRpcSessionId),
  );

  const cockpitDiffSelection = useAppSelector(selectCockpitDiffSelection);
  const cockpitFollowLatest = useAppSelector(selectCockpitFollowLatest);
  const commentsForLiveSession = useAppSelector(selectCommentsForLiveSession);
  const overallByTurnForLiveSession = useAppSelector(selectOverallByTurnForLiveSession);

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

  const [isWhatsLeftExpanded, setIsWhatsLeftExpanded] = useState(false);
  const workspaceRoot = workspace?.root ?? null;

  const checklistTab = makeArtifactTab(
    "task-cockpit-checklist",
    checklistPath,
    checklistContent,
    "checklist.md",
  );
  const traceTab = makeArtifactTab("task-cockpit-trace", tracePath, traceContent, "trace.md");
  const planTab = makeArtifactTab("task-cockpit-plan", planPath, planContent, "plan.md");
  const structuredChecklist = checklistTab ? parseChecklistDocument(checklistContent) : null;
  const structuredTrace = traceContent ? parseTraceDocument(traceContent) : null;
  const visibleTurns = useMemo(() => getVisibleTurns(turns), [turns]);
  const touchedFiles = useMemo(() => fileActivitySummary(turns), [turns]);
  const cockpitToolCalls = useMemo(
    () => buildCockpitToolCallEntries(piRpcActivityLog),
    [piRpcActivityLog],
  );
  const aiSessionContext = useMemo(
    () => deriveAiSessionContext(piRpcActivityLog),
    [piRpcActivityLog],
  );
  const latestAssistantMessage = aiSessionContext.latestAssistantMessage;
  const failedToolCalls = aiSessionContext.failedToolCalls;
  const skillActivity = aiSessionContext.skills;

  useCockpitAutoSelect(liveCockpitSessionId);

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
      if (!resolvedPath || resolvedPath.startsWith("#") || !task) return;
      try {
        await dispatch(openTaskArtifactForTask({ task, fileName: resolvedPath })).unwrap();
        dispatch(workspaceErrorSet(null));
      } catch (error) {
        dispatch(workspaceErrorSet(formatError(error, `open link ${href}`)));
      }
    },
    [dispatch, task],
  );

  const handleSubmitReview = useCallback(
    async (overallBody: string) => {
      const turnId = cockpitDiffSelection?.turnId;
      if (!turnId || !livePiRpcSessionId) return;

      const turnComments = commentsForSelectedTurn(turnId);
      const turn = turns.find((t) => t.turnId === turnId);
      if (!turn) return;

      const formatted = formatReviewMessage(turn, turnComments, workspaceRoot ?? "", overallBody);

      try {
        dispatch(userInputSent({ sessionId: livePiRpcSessionId, text: formatted }));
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

  const openAiMessageTab = useCallback(
    (message: AiSessionMessage) => {
      dispatch(
        aiMessageTabOpened({
          id: message.id,
          kind: message.kind,
          label: message.label,
          body: message.body,
          ts: message.ts,
        }),
      );
    },
    [dispatch],
  );

  const railResizeRef = useRef<HTMLDivElement | null>(null);

  function startRailResize(event: React.MouseEvent<HTMLDivElement>) {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = cockpitRailWidth;
    withGlobalDrag("col-resize", (e: MouseEvent) => {
      dispatch(cockpitRailWidthChanged(clamp(startWidth - (e.clientX - startX), 220, 620)));
    });
  }

  function selectDiff(selection: typeof cockpitDiffSelection) {
    if (liveCockpitSessionId !== null) {
      dispatch(cockpitDiffSelected({ sessionId: liveCockpitSessionId, selection, source: "user" }));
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
      <CockpitTurnTimeline
        turns={visibleTurns}
        selected={cockpitDiffSelection}
        onSelect={selectDiff}
        onRevealFile={(filePath) => dispatch(revealFileInProjectBrowser({ filePath }))}
        onOpenAgentDiffTab={(path, edits) => dispatch(agentDiffTabOpened({ path, edits }))}
        workspaceRoot={workspaceRoot}
      />
    );
  }

  function renderToolCalls() {
    return (
      <section className="cockpit-session-widget task-cockpit-tool-calls-widget">
        <div className="cockpit-session-widget-header">
          <div>
            <h3>Tool calls</h3>
            <p>
              {cockpitToolCalls.length === 0
                ? "Pi RPC tool calls appear here as the session runs."
                : "Collapsed Pi RPC tool-call entries from the live session."}
            </p>
          </div>
          {cockpitToolCalls.length > 0 ? (
            <span className="cockpit-session-widget-count">
              {cockpitToolCalls.length} call{cockpitToolCalls.length === 1 ? "" : "s"}
            </span>
          ) : null}
        </div>
        {cockpitToolCalls.length === 0 ? (
          <div className="cockpit-read-files-empty">
            No tool calls captured for this Pi session.
          </div>
        ) : (
          <div className="task-cockpit-tool-call-list" aria-label="Pi RPC tool calls">
            {cockpitToolCalls.map((call) => {
              const summary = toolInputSummary(call.name, call.input);
              const filePath = toolInputPath(call.input) ?? call.result?.filePath ?? null;
              return (
                <LazyActivityDetails
                  key={call.id}
                  className="task-cockpit-tool-call"
                  summaryClassName="task-cockpit-tool-call-summary-row"
                  summary={
                    <>
                      <span className="task-cockpit-tool-call-name">{call.name}</span>
                      <span className="task-cockpit-tool-call-summary">
                        {filePath ? workspaceRelativePath(filePath, workspaceRoot) : summary}
                      </span>
                      <span
                        className={`task-cockpit-tool-call-status${call.result?.isError ? " error" : ""}`}
                      >
                        {call.result ? (call.result.isError ? "error" : "done") : "running"}
                      </span>
                    </>
                  }
                >
                  <CockpitToolCallBody call={call} />
                </LazyActivityDetails>
              );
            })}
          </div>
        )}
      </section>
    );
  }

  function renderDiffPane() {
    return (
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
        onOpenReview={() => {
          dispatch(cockpitRailPanelSet("review"));
          dispatch(cockpitRailExpandedSet(true));
        }}
        reviewCount={
          cockpitDiffSelection ? commentsForSelectedTurn(cockpitDiffSelection.turnId).length : 0
        }
        workspaceRoot={workspaceRoot}
      />
    );
  }

  function renderLatestAssistantMessage() {
    return (
      <section className="cockpit-session-widget task-cockpit-ai-message-widget">
        <div className="cockpit-session-widget-header">
          <div>
            <h3>Latest assistant message</h3>
            <p>
              {latestAssistantMessage
                ? "Newest assistant output from the live Pi session."
                : "Assistant output appears here when the session responds."}
            </p>
          </div>
          {aiSessionContext.messages.length > 0 ? (
            <span className="cockpit-session-widget-count">
              {aiSessionContext.messages.length} msg
              {aiSessionContext.messages.length === 1 ? "" : "s"}
            </span>
          ) : null}
        </div>
        {latestAssistantMessage ? (
          <div className="task-cockpit-ai-message-card">
            <pre>{truncatePreview(latestAssistantMessage.preview)}</pre>
            <div className="task-cockpit-ai-message-actions">
              <span>
                {latestAssistantMessage.isCompacted ? "Summary retained" : "Full text available"}
              </span>
              <button
                className="secondary-button compact-button"
                onClick={() => openAiMessageTab(latestAssistantMessage)}
              >
                Open message
              </button>
            </div>
          </div>
        ) : (
          <div className="cockpit-read-files-empty">No assistant messages captured yet.</div>
        )}
      </section>
    );
  }

  function renderFailedToolCalls() {
    return (
      <section className="cockpit-session-widget task-cockpit-failed-tools-widget">
        <div className="cockpit-session-widget-header">
          <div>
            <h3>Failed tool calls</h3>
            <p>
              {failedToolCalls.length === 0
                ? "No failed Pi tool calls in this session."
                : "Errors that may need operator attention."}
            </p>
          </div>
          {failedToolCalls.length > 0 ? (
            <span className="cockpit-session-widget-count warning">
              {failedToolCalls.length} failed
            </span>
          ) : null}
        </div>
        {failedToolCalls.length === 0 ? (
          <div className="cockpit-read-files-empty">No failures captured.</div>
        ) : (
          <div className="task-cockpit-failed-tool-list">
            {failedToolCalls.slice(0, 6).map((call) => (
              <article key={`${call.id}:${call.ts}`} className="task-cockpit-failed-tool-row">
                <span className="task-cockpit-tool-call-name">{call.name}</span>
                <span className="task-cockpit-tool-call-summary">
                  {workspaceRelativePath(call.summary, workspaceRoot)}
                </span>
                <span className="task-cockpit-failed-tool-result">{call.result}</span>
              </article>
            ))}
          </div>
        )}
      </section>
    );
  }

  function renderSkillActivity() {
    return (
      <section className="cockpit-session-widget task-cockpit-skills-widget">
        <div className="cockpit-session-widget-header">
          <div>
            <h3>Skills read</h3>
            <p>
              {skillActivity.length === 0
                ? "No skill files detected in read activity."
                : "Skill references detected from read tool activity."}
            </p>
          </div>
          {skillActivity.length > 0 ? (
            <span className="cockpit-session-widget-count">
              {skillActivity.length} skill{skillActivity.length === 1 ? "" : "s"}
            </span>
          ) : null}
        </div>
        {skillActivity.length === 0 ? (
          <div className="cockpit-read-files-empty">No skills read yet.</div>
        ) : (
          <div className="task-cockpit-skill-list">
            {skillActivity.map((skill) => (
              <article key={skill.name} className="task-cockpit-skill-row">
                <span className="cockpit-read-file-name">{skill.name}</span>
                <span className="cockpit-read-file-path">
                  {workspaceRelativePath(skill.path, workspaceRoot)}
                </span>
                <span className="cockpit-read-file-meta">
                  {skill.readCount} read{skill.readCount === 1 ? "" : "s"}
                </span>
              </article>
            ))}
          </div>
        )}
      </section>
    );
  }

  function renderGeneralTab() {
    return (
      <div className="task-cockpit-general-grid">
        <section className="task-cockpit-general-main">
          {renderLatestAssistantMessage()}
          {renderFailedToolCalls()}
          <CockpitReadFilesWidget
            files={sessionReadFiles}
            onOpenFile={(path) => dispatch(openFile({ path, source: "project" }))}
            onRevealFile={(path) => dispatch(revealFileInProjectBrowser({ filePath: path }))}
            onCopyPath={(path) => void navigator.clipboard?.writeText(path)}
          />
        </section>
        <section className="cockpit-session-widget task-cockpit-file-activity-widget">
          <div className="cockpit-session-widget-header">
            <div>
              <h3>Files touched</h3>
              <p>
                {touchedFiles.length === 0
                  ? "No successful edit/write activity yet."
                  : "All latest files changed by cockpit turns."}
              </p>
            </div>
            {touchedFiles.length > 0 ? (
              <span className="cockpit-session-widget-count">
                {touchedFiles.length} file{touchedFiles.length === 1 ? "" : "s"}
              </span>
            ) : null}
          </div>
          {touchedFiles.length === 0 ? (
            <div className="cockpit-read-files-empty">
              Edited files will appear here as Pi tool calls complete.
            </div>
          ) : (
            <div className="cockpit-read-files-list" aria-label="Files touched by cockpit turns">
              {touchedFiles.map((file) => (
                <article key={file.path} className="cockpit-read-file-row">
                  <button
                    className="cockpit-read-file-main"
                    onClick={() => dispatch(openFile({ path: file.path, source: "project" }))}
                  >
                    <span className="cockpit-read-file-name">
                      {file.path.split("/").pop() ?? file.path}
                    </span>
                    <span className="cockpit-read-file-path">
                      {workspaceRelativePath(file.path, workspaceRoot)}
                    </span>
                  </button>
                  <div className="cockpit-read-file-meta">
                    <span>
                      {file.edits} edit{file.edits === 1 ? "" : "s"}
                    </span>
                  </div>
                  <div className="cockpit-read-file-actions">
                    <button
                      className="secondary-button compact-button icon-button"
                      onClick={() => dispatch(revealFileInProjectBrowser({ filePath: file.path }))}
                      title="Reveal in project tree"
                    >
                      📁
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
        <section className="task-cockpit-column task-cockpit-general-tool-calls">
          {renderSkillActivity()}
          {renderToolCalls()}
        </section>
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

  function renderReviewTab() {
    return (
      <div
        className={`task-cockpit-review-tab${isReviewRailExpanded ? " review-open" : " review-closed"}`}
        style={{ ["--rail-width" as string]: `${cockpitRailWidth}px` }}
      >
        <section className="task-cockpit-column task-cockpit-timeline-column">
          {renderTimeline()}
        </section>
        <section className="task-cockpit-column task-cockpit-diff-column">
          {renderDiffPane()}
        </section>
        {isReviewRailExpanded ? (
          <>
            <div
              className="cockpit-rail-resizer"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize review panel"
              ref={railResizeRef}
              onMouseDown={startRailResize}
            >
              <button
                className="sidebar-collapse-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  dispatch(cockpitRailExpandedSet(false));
                }}
                title="Hide review panel"
                aria-label="Hide review panel"
              >
                ▶
              </button>
            </div>
            <section className="task-cockpit-column task-cockpit-rail-column open">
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
            </section>
          </>
        ) : (
          <button
            className="cockpit-rail-show-toggle"
            onClick={() => dispatch(cockpitRailExpandedSet(true))}
            title="Show review panel"
            aria-label="Show review panel"
          >
            ◀
          </button>
        )}
      </div>
    );
  }

  function renderActiveTab() {
    switch (activeCockpitTab) {
      case "checklist":
        return renderChecklistTab();
      case "trace":
        return renderTraceTab();
      case "plan":
        return renderPlanTab();
      case "diff":
        return renderDiffTab();
      case "review":
        return renderReviewTab();
      case "general":
      default:
        return renderGeneralTab();
    }
  }

  const diffFileCount = useMemo(() => {
    const paths = new Set<string>();
    for (const turn of visibleTurns) {
      for (const file of getTurnFiles(turn)) paths.add(file.path);
    }
    return paths.size;
  }, [visibleTurns]);
  const reviewCount = commentsForLiveSession.length;
  const activeArtifact =
    activeCockpitTab === "checklist"
      ? { task, fileName: "checklist.md", enabled: Boolean(task) }
      : activeCockpitTab === "trace"
        ? { task, fileName: "trace.md", enabled: Boolean(task?.latestVersion) }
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
          const badge =
            tab.id === "diff" && diffFileCount > 0
              ? String(diffFileCount)
              : tab.id === "review" && reviewCount > 0
                ? String(reviewCount)
                : null;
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
    </div>
  );
}
