import { useCallback, useMemo, useState } from "react";
import { useCockpitAutoSelect } from "../hooks/useCockpitAutoSelect";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { RootState } from "../store/store";
import {
  selectCockpitTaskPath,
  selectCockpitChecklist,
  selectCockpitTrace,
  selectCockpitPlan,
} from "../store/selectors/cockpitSelectors";
import { selectPiRpcActivityLogForSession } from "../store/selectors/piRpcSelectors";
import {
  selectLiveCockpitSessionId,
  selectLivePiRpcSessionId,
  selectEditingNowPath,
  selectTurns,
} from "../store/selectors/harnessSelectors";
import {
  selectCockpitDiffSelection,
  selectCockpitFollowLatest,
} from "../store/selectors/sessionsSelectors";
import { openFile, openTaskArtifactForTask } from "../store/thunks/tabsThunks";
import {
  revealFileInProjectBrowser,
  revealTaskPathInProjectBrowser,
} from "../store/thunks/workspaceThunks";
import { cockpitDiffSelected, cockpitFollowLatestSet } from "../store/slices/sessionsSlice";
import { cockpitRailPanelSet, workspaceErrorSet } from "../store/slices/uiPrefsSlice";
import { type PiRpcActivityEntry } from "../store/slices/piRpcSlice";
import { agentDiffTabOpened } from "../store/slices/tabsSlice";
import type { OpenTab, TaskSummary } from "../types";
import { findTaskForPath, parseChecklistDocument, parseTraceDocument } from "../parsers";
import { joinPath } from "../parsers";
import { formatError } from "../lib/format";
import { EmptyState, MarkdownContent } from "../sharedComponents";
import {
  TaskStatusCockpitMeta,
  ChecklistStructuredPane,
} from "../components/StructuredChecklistPane";
import { TracePreviewPane } from "../components/StructuredTracePane";
import { CockpitTurnTimeline } from "../components/CockpitTurnTimeline";
import { getTurnFiles, getVisibleTurns } from "../lib/cockpit";
import { CockpitDiffPane } from "../components/CockpitDiffPane";
import { LazyActivityDetails } from "../components/LazyActivityDetails";
import { workspaceRelativePath } from "../utils";
import { deriveAiSessionContext, type FailedToolCallSummary } from "../lib/aiSessionContext";
import { resolveMarkdownLinkTarget } from "../lib/markdownLinks";

// TaskCockpitPane — main live cockpit surface.
// T129: the cockpit is a selected-task tabbed workspace. Checklist, trace,
// plan, diff, and general session context live inside cockpit tabs.

const COCKPIT_TABS = [
  { id: "general", label: "General", icon: "🧭" },
  { id: "checklist", label: "Checklist", icon: "📋" },
  { id: "trace", label: "Trace", icon: "🕘" },
  { id: "plan", label: "Plan", icon: "📝" },
  { id: "diff", label: "Diff", icon: "Δ" },
  { id: "ai", label: "Latest AI", icon: "💬" },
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

function formatToolInput(name: string, input: unknown): string {
  const raw = input as Record<string, unknown> | undefined;
  const command = raw?.command;
  if (typeof command === "string" && command) return command;
  if (name.toLowerCase() === "bash") return toolInputSummary(name, input);
  try {
    return JSON.stringify(input ?? {}, null, 2);
  } catch {
    return String(input ?? "");
  }
}

function toolCategoryLabel(name: string, input: unknown): string {
  const raw = input as Record<string, unknown> | undefined;
  if (name.toLowerCase() === "bash") return "shell";
  if (typeof raw?.query === "string") return "search";
  if (typeof raw?.url === "string") return "network";
  if (toolInputPath(input)) return "file";
  return "tool";
}

function formatToolResultPreview(call: CockpitToolCallEntry, maxChars = 180): string {
  if (!call.result) return "Still running";
  const text =
    call.result.resultMeta ?? call.result.content ?? (call.result.isError ? "failed" : "completed");
  return truncatePreview(text, maxChars);
}

function formatToolResultDetails(
  result: Extract<PiRpcActivityEntry, { type: "tool-result" }>,
): string {
  const parts = [result.resultMeta, result.content].filter(
    (part): part is string => typeof part === "string" && part.trim().length > 0,
  );
  return parts.length > 0 ? parts.join("\n\n") : result.isError ? "failed" : "completed";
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
      <div className="task-cockpit-tool-call-section">
        <strong>Input</strong>
        <pre>{formatToolInput(call.name, call.input)}</pre>
      </div>
      {call.result ? (
        <div className="task-cockpit-tool-call-section task-cockpit-tool-call-result">
          <strong>Result</strong>
          <pre>{formatToolResultDetails(call.result)}</pre>
        </div>
      ) : (
        <div className="task-cockpit-tool-call-section task-cockpit-tool-call-result pending">
          <strong>Result</strong>
          <span>Waiting for Pi RPC result…</span>
        </div>
      )}
    </div>
  );
}

function formatFailedToolInput(call: FailedToolCallSummary): string {
  if (call.input !== undefined) return formatToolInput(call.name, call.input);
  return call.summary;
}

function FailedToolCallBody({ call }: { call: FailedToolCallSummary }) {
  return (
    <div className="task-cockpit-tool-call-body">
      <div className="task-cockpit-tool-call-section">
        <strong>Input</strong>
        <pre>{formatFailedToolInput(call)}</pre>
      </div>
      <div className="task-cockpit-tool-call-section task-cockpit-tool-call-result">
        <strong>Result</strong>
        <pre>{call.result}</pre>
      </div>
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

  const activeCockpitRailPanel = useAppSelector((s: RootState) => s.uiPrefs.activeCockpitRailPanel);
  const activeCockpitTab: CockpitTabId = isCockpitTabId(activeCockpitRailPanel)
    ? activeCockpitRailPanel
    : "general";

  const liveCockpitSessionId = useAppSelector(selectLiveCockpitSessionId);
  const livePiRpcSessionId = useAppSelector(selectLivePiRpcSessionId);
  const editingNowPath = useAppSelector(selectEditingNowPath);
  const turns = useAppSelector(selectTurns);
  const piRpcActivityLog = useAppSelector((s: RootState) =>
    selectPiRpcActivityLogForSession(s, livePiRpcSessionId),
  );
  const isLivePiRpcRunning = useAppSelector((s: RootState) =>
    livePiRpcSessionId ? (s.piRpc.sessions[livePiRpcSessionId]?.isRunning ?? false) : false,
  );

  const cockpitDiffSelection = useAppSelector(selectCockpitDiffSelection);
  const cockpitFollowLatest = useAppSelector(selectCockpitFollowLatest);

  const [isWhatsLeftExpanded, setIsWhatsLeftExpanded] = useState(false);
  const [isAiPinnedToLatest, setIsAiPinnedToLatest] = useState(true);
  const [selectedAiMessageId, setSelectedAiMessageId] = useState<string | null>(null);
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
  const cockpitToolCalls = useMemo(
    () => buildCockpitToolCallEntries(piRpcActivityLog),
    [piRpcActivityLog],
  );
  const aiSessionContext = useMemo(
    () => deriveAiSessionContext(piRpcActivityLog),
    [piRpcActivityLog],
  );
  const browsableAiMessages = useMemo(() => {
    const assistantMessages = aiSessionContext.messages.filter(
      (message) => message.kind === "assistant",
    );
    return assistantMessages.length > 0
      ? assistantMessages
      : aiSessionContext.messages.filter((message) => message.kind === "thinking");
  }, [aiSessionContext.messages]);
  const latestAiMessage = browsableAiMessages[0] ?? null;
  const aiMessageCounts = useMemo(
    () =>
      aiSessionContext.messages.reduce(
        (counts, message) => {
          counts[message.kind] += 1;
          return counts;
        },
        { assistant: 0, thinking: 0 },
      ),
    [aiSessionContext.messages],
  );
  const failedToolCalls = aiSessionContext.failedToolCalls;
  const contextLoads = aiSessionContext.contextLoads;
  const contextLoadTotalSize = aiSessionContext.contextLoadTotalSize;
  const markdownReads = aiSessionContext.markdownReads;
  const markdownReadTotalSize = aiSessionContext.markdownReadTotalSize;
  const latestAiMessageIsStreaming = useMemo(() => {
    if (!isLivePiRpcRunning || !latestAiMessage) return false;
    const lastEntry = piRpcActivityLog[piRpcActivityLog.length - 1];
    if (!lastEntry || lastEntry.ts !== latestAiMessage.ts) return false;
    return lastEntry.type === "text" || (lastEntry.type === "thinking" && !lastEntry.complete);
  }, [isLivePiRpcRunning, latestAiMessage, piRpcActivityLog]);
  const selectedAiMessage = isAiPinnedToLatest
    ? latestAiMessage
    : ((selectedAiMessageId
        ? (browsableAiMessages.find((message) => message.id === selectedAiMessageId) ?? null)
        : null) ?? latestAiMessage);
  const selectedAiMessageIndex = selectedAiMessage
    ? browsableAiMessages.findIndex((message) => message.id === selectedAiMessage.id)
    : -1;
  const isShowingLatestAiMessage = selectedAiMessageIndex === 0;
  const selectedAiMessageIsStreaming =
    isAiPinnedToLatest && isShowingLatestAiMessage && latestAiMessageIsStreaming;
  const selectedAiMessagePosition = selectedAiMessageIndex >= 0 ? selectedAiMessageIndex + 1 : 0;
  const hasOlderAiMessage =
    selectedAiMessageIndex >= 0 && selectedAiMessageIndex < browsableAiMessages.length - 1;
  const hasNewerAiMessage = selectedAiMessageIndex > 0;

  useCockpitAutoSelect(liveCockpitSessionId);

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

  const browseAiMessage = useCallback(
    (direction: "older" | "newer") => {
      if (!selectedAiMessage || selectedAiMessageIndex < 0) return;
      const nextIndex =
        direction === "older" ? selectedAiMessageIndex + 1 : selectedAiMessageIndex - 1;
      const nextMessage = browsableAiMessages[nextIndex];
      if (!nextMessage) return;
      if (nextIndex === 0) {
        setIsAiPinnedToLatest(true);
        setSelectedAiMessageId(null);
        return;
      }
      setIsAiPinnedToLatest(false);
      setSelectedAiMessageId(nextMessage.id);
    },
    [browsableAiMessages, selectedAiMessage, selectedAiMessageIndex],
  );

  const pinLatestAiMessage = useCallback(() => {
    setIsAiPinnedToLatest(true);
    setSelectedAiMessageId(null);
  }, []);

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
      <section className="cockpit-session-widget task-cockpit-general-quadrant task-cockpit-general-quadrant-tools task-cockpit-tool-calls-widget">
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
                      <span className="task-cockpit-tool-call-headline">
                        <span className="task-cockpit-tool-call-name">{call.name}</span>
                        <span className="task-cockpit-tool-call-kind">
                          {toolCategoryLabel(call.name, call.input)}
                        </span>
                      </span>
                      <span className="task-cockpit-tool-call-summary">
                        {filePath ? workspaceRelativePath(filePath, workspaceRoot) : summary}
                      </span>
                      <span
                        className={`task-cockpit-tool-call-status${call.result?.isError ? " error" : ""}`}
                      >
                        {call.result ? (call.result.isError ? "error" : "done") : "running"}
                      </span>
                      <span
                        className={`task-cockpit-tool-call-result-preview${call.result?.isError ? " error" : ""}`}
                      >
                        {formatToolResultPreview(call)}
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
        followLatest={cockpitFollowLatest}
        onFollowLatestChange={(enabled) => {
          if (liveCockpitSessionId !== null)
            dispatch(cockpitFollowLatestSet({ sessionId: liveCockpitSessionId, enabled }));
        }}
        workspaceRoot={workspaceRoot}
      />
    );
  }

  function renderMarkdownReads() {
    return (
      <section className="cockpit-session-widget task-cockpit-general-quadrant task-cockpit-general-quadrant-markdown task-cockpit-markdown-reads-widget">
        <div className="cockpit-session-widget-header">
          <div>
            <h3>Markdown files read</h3>
            <p>
              {markdownReads.length === 0
                ? "No Markdown read tool activity detected in this session."
                : "Successful Markdown file reads, excluding skills and slash commands."}
            </p>
          </div>
          {markdownReads.length > 0 ? (
            <div className="cockpit-session-widget-count-group" aria-label="Markdown read totals">
              <span className="cockpit-session-widget-count">
                {markdownReads.length} file{markdownReads.length === 1 ? "" : "s"}
              </span>
              <span className="cockpit-session-widget-count">
                Total {markdownReadTotalSize.label}
              </span>
            </div>
          ) : null}
        </div>
        {markdownReads.length === 0 ? (
          <div className="cockpit-read-files-empty">No Markdown files read yet.</div>
        ) : (
          <div className="task-cockpit-skill-list" aria-label="Markdown files read">
            {markdownReads.map((read) => (
              <article key={read.path} className="task-cockpit-skill-row cockpit-read-file-row">
                <span className="cockpit-read-file-main">
                  <span className="cockpit-read-file-name">{read.name}</span>
                  <span className="cockpit-read-file-path">
                    {workspaceRelativePath(read.path, workspaceRoot)}
                  </span>
                </span>
                <span className="cockpit-read-file-meta">
                  <span className="cockpit-read-file-meta-part">
                    {read.readCount} read{read.readCount === 1 ? "" : "s"}
                  </span>{" "}
                  <span className="cockpit-read-file-meta-separator">·</span>{" "}
                  <span className="cockpit-read-file-meta-part">{read.size.label}</span>
                </span>
              </article>
            ))}
          </div>
        )}
      </section>
    );
  }

  function renderLatestAssistantMessage() {
    const aiTab = selectedAiMessage
      ? {
          id: `task-cockpit-ai-message-preview:${selectedAiMessage.id}`,
          path: task?.path ?? "assistant-message.md",
          name: "assistant-message.md",
          content: selectedAiMessage.body,
          savedContent: selectedAiMessage.body,
          isDirty: false,
          language: "markdown",
          isMarkdown: true,
          isImage: false,
          imageUrl: null,
          isReadOnly: true,
          kind: "task-artifact" as const,
        }
      : null;
    return (
      <section className="cockpit-session-widget task-cockpit-ai-message-tab-widget">
        <div className="cockpit-session-widget-header">
          <div>
            <h3>Latest AI message</h3>
            <p>
              {selectedAiMessage
                ? selectedAiMessageIsStreaming
                  ? "Live preview from the current Pi response."
                  : isShowingLatestAiMessage
                    ? selectedAiMessage.kind === "assistant"
                      ? "Newest completed assistant output from the live Pi session."
                      : "Newest completed thinking output from the live Pi session."
                    : `Browsing prior ${selectedAiMessage.label.toLowerCase()} output from the live Pi session.`
                : "Assistant or thinking output appears here when the session responds."}
            </p>
          </div>
          {aiSessionContext.messages.length > 0 ? (
            <div className="cockpit-session-widget-count-group" aria-label="AI message counts">
              <span className="cockpit-session-widget-count">
                Assistant {aiMessageCounts.assistant}
              </span>
              <span className="cockpit-session-widget-count">
                Thinking {aiMessageCounts.thinking}
              </span>
            </div>
          ) : null}
        </div>
        {selectedAiMessage && aiTab ? (
          <div className="task-cockpit-ai-message-card task-cockpit-ai-message-card-full">
            <div className="task-cockpit-ai-message-markdown task-cockpit-ai-message-markdown-full">
              {selectedAiMessageIsStreaming ? (
                <pre className="task-cockpit-ai-message-plain pi-entry-pre">
                  {selectedAiMessage.body}
                </pre>
              ) : (
                <div className="task-cockpit-ai-message-rich pi-entry-markdown">
                  <MarkdownContent
                    tab={aiTab}
                    content={selectedAiMessage.body}
                    onOpenMarkdownLink={(href) =>
                      void handleMarkdownLinkClick(
                        `${workspaceRoot ?? ""}/__pi_rpc_activity__.md`,
                        href,
                      )
                    }
                  />
                </div>
              )}
            </div>
            <div className="task-cockpit-ai-message-actions">
              <div className="task-cockpit-ai-message-status">
                <span>{isAiPinnedToLatest ? "Pinned to latest" : "Browsing history"}</span>
                <span>
                  Message {selectedAiMessagePosition} of {browsableAiMessages.length}
                </span>
                <span>
                  {selectedAiMessageIsStreaming
                    ? "Live preview"
                    : selectedAiMessage.isCompacted
                      ? "Summary retained"
                      : "Full text available"}
                </span>
              </div>
              <div className="task-cockpit-ai-message-controls" aria-label="AI message browsing">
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
        ) : (
          <div className="cockpit-read-files-empty">
            No assistant or thinking messages captured yet.
          </div>
        )}
      </section>
    );
  }

  function renderFailedToolCalls() {
    return (
      <section className="cockpit-session-widget task-cockpit-general-quadrant task-cockpit-general-quadrant-failed task-cockpit-failed-tools-widget">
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
          <div
            className="task-cockpit-tool-call-list task-cockpit-failed-tool-list"
            aria-label="Failed Pi RPC tool calls"
          >
            {failedToolCalls.slice(0, 6).map((call) => (
              <LazyActivityDetails
                key={`${call.id}:${call.ts}`}
                className="task-cockpit-tool-call task-cockpit-failed-tool-call"
                summaryClassName="task-cockpit-tool-call-summary-row"
                summary={
                  <>
                    <span className="task-cockpit-tool-call-headline">
                      <span className="task-cockpit-tool-call-name">{call.name}</span>
                      <span className="task-cockpit-tool-call-kind">failed</span>
                    </span>
                    <span className="task-cockpit-tool-call-summary">
                      {workspaceRelativePath(call.filePath ?? call.summary, workspaceRoot)}
                    </span>
                    <span className="task-cockpit-tool-call-status error">error</span>
                    <span className="task-cockpit-tool-call-result-preview error">
                      {call.result}
                    </span>
                  </>
                }
              >
                <FailedToolCallBody call={call} />
              </LazyActivityDetails>
            ))}
          </div>
        )}
      </section>
    );
  }

  function renderContextLoads() {
    return (
      <section className="cockpit-session-widget task-cockpit-general-quadrant task-cockpit-general-quadrant-context task-cockpit-skills-widget">
        <div className="cockpit-session-widget-header">
          <div>
            <h3>Skills & commands read</h3>
            <p>
              {contextLoads.length === 0
                ? "No skill or command files detected in read activity."
                : "Skills and slash-command docs detected from read tool activity."}
            </p>
          </div>
          {contextLoads.length > 0 ? (
            <div
              className="cockpit-session-widget-count-group"
              aria-label="Skills and commands read totals"
            >
              <span className="cockpit-session-widget-count">
                {contextLoads.length} item{contextLoads.length === 1 ? "" : "s"}
              </span>
              <span className="cockpit-session-widget-count">
                Total {contextLoadTotalSize.label}
              </span>
            </div>
          ) : null}
        </div>
        {contextLoads.length === 0 ? (
          <div className="cockpit-read-files-empty">No skills or commands read yet.</div>
        ) : (
          <div className="task-cockpit-skill-list">
            {contextLoads.map((load) => (
              <article
                key={`${load.kind}:${load.name}`}
                className="task-cockpit-skill-row cockpit-read-file-row"
              >
                <span className="cockpit-read-file-main">
                  <span className="cockpit-read-file-name">{load.name}</span>
                  <span className="cockpit-read-file-path">
                    {workspaceRelativePath(load.path, workspaceRoot)}
                  </span>
                </span>
                <span className="cockpit-read-file-meta">
                  <span className="cockpit-read-file-meta-part">{load.kind}</span>{" "}
                  <span className="cockpit-read-file-meta-separator">·</span>{" "}
                  <span className="cockpit-read-file-meta-part">
                    {load.readCount} read{load.readCount === 1 ? "" : "s"}
                  </span>{" "}
                  <span className="cockpit-read-file-meta-separator">·</span>{" "}
                  <span className="cockpit-read-file-meta-part">{load.size.label}</span>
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
      <div
        className="task-cockpit-general-grid"
        aria-label="General tab four-quadrant session overview"
      >
        {renderMarkdownReads()}
        {renderContextLoads()}
        {renderFailedToolCalls()}
        {renderToolCalls()}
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
      case "checklist":
        return renderChecklistTab();
      case "trace":
        return renderTraceTab();
      case "plan":
        return renderPlanTab();
      case "diff":
        return renderDiffTab();
      case "ai":
        return renderLatestAssistantMessage();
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
    </div>
  );
}
