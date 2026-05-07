import { useEffect, useMemo, useRef } from "react";
import type { AgentStatus, CockpitDiffSelection, CockpitTurn, EditRecord, EpicSummary, OpenTab, TaskSummary } from "./types";
import { parseChecklistDocument, parseTraceDocument } from "./parsers";
import { EmptyState, MarkdownContent } from "./components";
import { TaskStatusCockpitMeta, ChecklistStructuredPane } from "./StructuredChecklistPane";
import { TracePreviewPane } from "./StructuredTracePane";
import { CockpitTurnTimeline, getVisibleTurns, getTurnFiles } from "./CockpitTurnTimeline";
import { CockpitDiffPane } from "./CockpitDiffPane";
import { workspaceRelativePath } from "./utils";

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
  activeCockpitRailPanel: "checklist" | "trace";
  onToggleRailExpanded: () => void;
  onSelectChecklistPanel: () => void;
  onSelectTracePanel: () => void;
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
        source: "task-cockpit",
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
        source: "task-cockpit",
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

      <div className={`task-cockpit-grid review-layout${isCockpitRailExpanded ? " checklist-open" : " checklist-closed"}`}>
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
          <CockpitDiffPane selection={cockpitDiffSelection} turns={visibleTurns} />
        </section>

        <section className={`task-cockpit-column task-cockpit-rail-column${isCockpitRailExpanded ? " open" : " collapsed"}`}>
          <div className="task-cockpit-rail-controls">
            {isCockpitRailExpanded ? (
              <div className="task-cockpit-rail-tabs">
                <button
                  type="button"
                  className={`task-cockpit-rail-tab compact${activeCockpitRailPanel === "checklist" ? " active" : ""}`}
                  onClick={onSelectChecklistPanel}
                  title="Checklist"
                >
                  📋
                </button>
                <button
                  type="button"
                  className={`task-cockpit-rail-tab compact${activeCockpitRailPanel === "trace" ? " active" : ""}`}
                  onClick={onSelectTracePanel}
                  title="Trace"
                >
                  🕘
                </button>
              </div>
            ) : null}
            <button type="button" className="task-cockpit-rail-toggle compact" onClick={onToggleRailExpanded} title={isCockpitRailExpanded ? "Hide side panel" : "Show side panel"}>
              <span aria-hidden="true">{isCockpitRailExpanded ? "▾" : "▸"}</span>
            </button>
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
        </section>
      </div>
    </div>
  );
}
