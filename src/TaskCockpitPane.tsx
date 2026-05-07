import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { DiffEditor } from "@monaco-editor/react";
import type { AgentStatus, CockpitDiffSelection, CockpitTurn, CockpitTurnFile, EditRecord, OpenTab, ParsedChecklistDocument, ParsedChecklistItem, ParsedTraceDocument, ParsedTraceEntry, TaskSummary } from "./types";
import {
  buildNewestFirstTraceEntries,
  inferLanguage,
  isChecklistPath,
  isPhaseHeading,
  isSectionBodyComplete,
  isTracePath,
  normalizeChecklistHeading,
  parseChecklistDocument,
  parseTraceDocument,
  parseTraceEntryHeading,
  prioritizeIncompleteItems,
  sortPhaseHeadingSections,
  summarizeChecklistItems,
} from "./parsers";
import { EmptyState, MarkdownContent, TaskProgressBar, TaskStatusBadge } from "./components";
import { relativeTime, workspaceRelativePath } from "./utils";

// ---------------------------------------------------------------------------
// TaskStatusCockpitMeta
// ---------------------------------------------------------------------------

export function TaskStatusCockpitMeta({ task }: { task: TaskSummary }) {
  const progressLabel = `${task.progressPercent ?? 0}%`;
  return (
    <div className="task-status-cockpit-meta">
      <TaskStatusBadge task={task} />
      <TaskProgressBar task={task} progressText={progressLabel} />
      <span className="tree-meta">{progressLabel}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// ChecklistSummaryBadge + ChecklistItemTree + ChecklistPhaseCard
// ---------------------------------------------------------------------------

export function ChecklistSummaryBadge({ items }: { items: ParsedChecklistItem[] }) {
  const summary = summarizeChecklistItems(items);
  if (summary.total === 0) return <span className="checklist-summary-badge">Narrative</span>;
  return <span className="checklist-summary-badge">{summary.checked}/{summary.total} done</span>;
}

export function ChecklistItemTree({
  items,
  compact = false,
  prioritizeIncomplete = false,
}: {
  items: ParsedChecklistItem[];
  compact?: boolean;
  prioritizeIncomplete?: boolean;
}) {
  const renderedItems = prioritizeIncomplete ? prioritizeIncompleteItems(items) : items;
  return (
    <ul className={compact ? "checklist-item-tree compact" : "checklist-item-tree"}>
      {renderedItems.map((item, index) => {
        const toneClass = item.checked === true ? "done" : item.checked === false ? "todo" : "neutral";
        const marker = item.kind === "group" ? "▸" : item.checked === true ? "✓" : item.checked === false ? "•" : "—";
        return (
          <li key={`${item.text}-${index}`} className={item.checked === true ? "checklist-item done" : "checklist-item"}>
            <div className="checklist-item-row">
              <span className={`checklist-check ${toneClass}`}>{marker}</span>
              <span className="checklist-item-text">{item.text}</span>
            </div>
            {item.children.length > 0 ? (
              <ChecklistItemTree items={item.children} compact={compact} prioritizeIncomplete={prioritizeIncomplete} />
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function parsePhaseDisplay(text: string) {
  const match = text.match(/^\*{0,2}Phase\s+([^\s*—–-]+)(?:\s*[-—–:]\s*(.+))?/i);
  if (!match) return { label: null, title: text };
  return {
    label: match[1] ?? null,
    title: match[2]?.trim() || text,
  };
}

export function ChecklistPhaseCard({ item, index }: { item: ParsedChecklistItem; index: number }) {
  const progress = summarizeChecklistItems(item.children.length > 0 ? item.children : [item]);
  const isDone = progress.total > 0 && progress.checked === progress.total;
  const phaseDisplay = parsePhaseDisplay(item.text);
  const phaseLabel = phaseDisplay.label ?? (item.sourceIndex !== undefined ? String(item.sourceIndex + 1) : String(index + 1));
  return (
    <div className={isDone ? "phase-card done" : "phase-card"}>
      <div className="phase-card-header">
        <div>
          <div className="phase-index">Phase {phaseLabel}</div>
          <div className="phase-title">{phaseDisplay.title}</div>
        </div>
        <div className="phase-progress-meta">
          <ChecklistSummaryBadge items={item.children.length > 0 ? item.children : [item]} />
        </div>
      </div>
      {item.children.length > 0 ? <ChecklistItemTree items={item.children} prioritizeIncomplete /> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// ChecklistStructuredPane
// ---------------------------------------------------------------------------

export function ChecklistStructuredPane({
  tab,
  document,
  isWhatsLeftExpanded,
  onToggleWhatsLeft,
  onOpenMarkdownLink,
  mode = "natural",
}: {
  tab: OpenTab;
  document: ParsedChecklistDocument;
  isWhatsLeftExpanded: boolean;
  onToggleWhatsLeft: () => void;
  onOpenMarkdownLink: (href: string | undefined) => void;
  mode?: "natural" | "cockpit";
}) {
  const introSection = document.intro.trim() ? (
    <section key="__intro" className="checklist-panel checklist-markdown-panel">
      <div className="checklist-panel-title">Overview</div>
      <MarkdownContent tab={tab} content={document.intro} onOpenMarkdownLink={onOpenMarkdownLink} />
    </section>
  ) : null;

  const isStructuredSection = (section: { heading: string; body: string }) => {
    const h = normalizeChecklistHeading(section.heading);
    return h.includes("what's left") || h.includes("whats left") || h === "phases" || h === "outputs";
  };

  const renderSection = (section: { heading: string; body: string }) => {
    const h = normalizeChecklistHeading(section.heading);

    if ((h.includes("what's left") || h.includes("whats left")) && document.whatsLeft.length > 0) {
      return (
        <section key={section.heading} className="checklist-panel checklist-resume-panel collapsible-resume-panel">
          <button type="button" className="checklist-collapse-toggle" onClick={onToggleWhatsLeft}>
            <span className="checklist-collapse-toggle-main">
              <span className="checklist-panel-eyebrow">Resume</span>
              <span className="checklist-panel-title">What&apos;s left</span>
            </span>
            <span className="checklist-collapse-toggle-meta">
              <ChecklistSummaryBadge items={document.whatsLeft} />
              <span className="checklist-collapse-chevron" aria-hidden="true">{isWhatsLeftExpanded ? "▾" : "▸"}</span>
            </span>
          </button>
          {isWhatsLeftExpanded ? <ChecklistItemTree items={document.whatsLeft} prioritizeIncomplete /> : null}
        </section>
      );
    }

    if (h === "phases" && document.phases.length > 0) {
      return (
        <section key={section.heading} className="checklist-panel">
          <div className="checklist-panel-header">
            <div>
              <div className="checklist-panel-eyebrow">Execution</div>
              <div className="checklist-panel-title">Phases</div>
            </div>
            <ChecklistSummaryBadge items={document.phases} />
          </div>
          <div className="phase-list">
            {prioritizeIncompleteItems(document.phases).map((phase, index) => (
              <ChecklistPhaseCard key={`${phase.text}-${index}`} item={phase} index={index} />
            ))}
          </div>
        </section>
      );
    }

    if (h === "outputs" && document.outputs.length > 0) {
      return (
        <section key={section.heading} className="checklist-panel">
          <div className="checklist-panel-header">
            <div>
              <div className="checklist-panel-eyebrow">Deliverables</div>
              <div className="checklist-panel-title">Outputs</div>
            </div>
            <ChecklistSummaryBadge items={document.outputs} />
          </div>
          <ChecklistItemTree items={document.outputs} compact prioritizeIncomplete />
        </section>
      );
    }

    // Individual ## Phase N headings (e.g. T006 table-based format)
    if (isPhaseHeading(section.heading)) {
      const isDone = isSectionBodyComplete(section.body);
      const phaseDisplay = parsePhaseDisplay(section.heading);
      const phaseLabel = phaseDisplay.label ?? section.heading;
      return (
        <div key={section.heading} className={isDone ? "phase-card done" : "phase-card"}>
          <div className="phase-card-header">
            <div>
              <div className="phase-index">Phase {phaseLabel}</div>
              <div className="phase-title">{phaseDisplay.title}</div>
            </div>
            <span className="checklist-summary-badge">{isDone ? "Done" : "Active"}</span>
          </div>
          {section.body.trim() ? (
            <MarkdownContent tab={tab} content={section.body} onOpenMarkdownLink={onOpenMarkdownLink} />
          ) : null}
        </div>
      );
    }

    return (
      <section key={section.heading} className="checklist-panel checklist-markdown-panel">
        <div className="checklist-panel-title">{section.heading}</div>
        <MarkdownContent tab={tab} content={section.body} onOpenMarkdownLink={onOpenMarkdownLink} />
      </section>
    );
  };

  const mainSections =
    mode === "cockpit"
      ? (() => {
          // Strip sections before the first structured section (Status, Goal …).
          // Keep everything from the first structured section onward, including
          // appendix sections that follow (Notes, Risks, …).
          // Then sort any ## Phase N sections: incomplete first, complete last.
          const firstStructuredIdx = document.sections.findIndex(isStructuredSection);
          if (firstStructuredIdx === -1) return [];
          return sortPhaseHeadingSections(document.sections.slice(firstStructuredIdx));
        })()
      : document.sections;

  return (
    <div className="markdown-preview checklist-structured-preview">
      {mode === "natural" ? introSection : null}
      {mainSections.map(renderSection)}
    </div>
  );
}

// ---------------------------------------------------------------------------
// TraceEntryCard + TracePreviewPane
// ---------------------------------------------------------------------------

export function TraceEntryCard({
  tab,
  entry,
  isLatest,
  onOpenMarkdownLink,
}: {
  tab: OpenTab;
  entry: ParsedTraceEntry;
  isLatest: boolean;
  onOpenMarkdownLink: (href: string | undefined) => void;
}) {
  const parsedHeading = parseTraceEntryHeading(entry.heading);
  return (
    <article className="trace-entry-card">
      <div className="trace-entry-header">
        <div>
          <div className="trace-entry-eyebrow">{isLatest ? "Latest entry" : "Trace entry"}</div>
          {parsedHeading.timestamp ? <div className="trace-entry-timestamp">{parsedHeading.timestamp}</div> : null}
          <div className="trace-entry-title">{parsedHeading.note}</div>
        </div>
      </div>
      {entry.body.trim() ? <MarkdownContent tab={tab} content={entry.body} onOpenMarkdownLink={onOpenMarkdownLink} /> : null}
    </article>
  );
}

export function TracePreviewPane({
  tab,
  document,
  onOpenMarkdownLink,
}: {
  tab: OpenTab;
  document: ParsedTraceDocument;
  onOpenMarkdownLink: (href: string | undefined) => void;
}) {
  const entries = useMemo(() => buildNewestFirstTraceEntries(document.entries), [document.entries]);
  return (
    <div className="markdown-preview trace-structured-preview">
      <section className="trace-overview-bar">
        <span className="checklist-overview-chip">
          <span className="checklist-overview-label">Trace</span>
          <span className="checklist-overview-value">Newest first</span>
        </span>
        <span className="checklist-overview-chip">
          <span className="checklist-overview-label">Entries</span>
          <span className="checklist-overview-value">{entries.length}</span>
        </span>
      </section>
      {document.intro.trim() ? (
        <section className="checklist-panel checklist-markdown-panel">
          <div className="checklist-panel-title">Overview</div>
          <MarkdownContent tab={tab} content={document.intro} onOpenMarkdownLink={onOpenMarkdownLink} />
        </section>
      ) : null}
      <section className="trace-entry-list">
        {entries.map((entry, index) => (
          <TraceEntryCard key={`${entry.heading}-${index}`} tab={tab} entry={entry} isLatest={index === 0} onOpenMarkdownLink={onOpenMarkdownLink} />
        ))}
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// MarkdownPreviewPane — used by EditorArea for normal .md file preview
// ---------------------------------------------------------------------------

export function MarkdownPreviewPane({
  tab,
  isWhatsLeftExpanded,
  onToggleWhatsLeft,
  onOpenMarkdownLink,
  scrollRef,
}: {
  tab: OpenTab;
  isWhatsLeftExpanded: boolean;
  onToggleWhatsLeft: () => void;
  onOpenMarkdownLink: (href: string | undefined) => void;
  scrollRef?: RefObject<HTMLDivElement | null>;
}) {
  const structuredChecklist = useMemo(
    () => (isChecklistPath(tab.path) ? parseChecklistDocument(tab.content) : null),
    [tab.path, tab.content],
  );
  const structuredTrace = useMemo(
    () => (isTracePath(tab.path) ? parseTraceDocument(tab.content) : null),
    [tab.path, tab.content],
  );

  if (structuredChecklist?.hasStructuredSurface) {
    return (
      <ChecklistStructuredPane
        tab={tab}
        document={structuredChecklist}
        isWhatsLeftExpanded={isWhatsLeftExpanded}
        onToggleWhatsLeft={onToggleWhatsLeft}
        onOpenMarkdownLink={onOpenMarkdownLink}
        mode="natural"
      />
    );
  }

  if (structuredTrace?.hasStructuredSurface) {
    return <TracePreviewPane tab={tab} document={structuredTrace} onOpenMarkdownLink={onOpenMarkdownLink} />;
  }

  return (
    <div className="markdown-preview" ref={scrollRef}>
      <MarkdownContent tab={tab} content={tab.content} onOpenMarkdownLink={onOpenMarkdownLink} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Cockpit timeline + diff pane
// ---------------------------------------------------------------------------

const INLINE_DIFF_WINDOW = 5;

function formatTurnClock(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function shouldShowPromptPreview(promptPreview: string | null): boolean {
  if (!promptPreview) return false;
  const normalized = promptPreview.trim().toLowerCase();
  return normalized.length > 0 && normalized !== "agent started" && normalized !== "resuming after retry";
}

export function isHarnessReviewPath(path: string): boolean {
  return (
    /\/epics\//.test(path) ||
    /\/audits\//.test(path) ||
    /\/reports\//.test(path) ||
    /\/(CLAUDE|README|SETUP|MEMORY|repos)\.md$/.test(path) ||
    /\/(INDEX|epic|checklist|plan|trace)\.md$/.test(path)
  );
}

function getTurnFiles(turn: CockpitTurn): CockpitTurnFile[] {
  return Object.values(turn.files)
    .filter((file) => !isHarnessReviewPath(file.path))
    .sort((left, right) => right.lastEditTs - left.lastEditTs);
}

export function getVisibleTurns(turns: CockpitTurn[]): CockpitTurn[] {
  return turns.filter((turn) => getTurnFiles(turn).some((file) => file.edits.length > 0));
}

function TurnTimeline({
  turns,
  selected,
  workspaceRoot,
  onSelect,
  onRevealFile,
  onOpenAgentDiffTab,
}: {
  turns: CockpitTurn[];
  selected: CockpitDiffSelection | null;
  workspaceRoot: string | null;
  onSelect: (selection: CockpitDiffSelection) => void;
  onRevealFile: (path: string) => void;
  onOpenAgentDiffTab: (path: string, edits: EditRecord[]) => void;
}) {
  if (turns.length === 0) {
    return <EmptyState title="No reviewable turns yet" body="Run the agent in this terminal session until file diffs are captured to populate reviewable turns." />;
  }

  return (
    <div className="task-cockpit-timeline-list">
      {turns.map((turn, index) => {
        const files = getTurnFiles(turn);
        const displayTurnNumber = turns.length - index;
        return (
          <article key={turn.turnId} className="task-cockpit-turn-card">
            <div className="task-cockpit-turn-header">
              <div>
                <div className="task-cockpit-turn-title">
                  Turn {displayTurnNumber} · {formatTurnClock(turn.startedTs)}
                </div>
                <div className="task-cockpit-turn-meta">
                  {turn.status === "in_progress" ? "In progress" : `Completed ${relativeTime(turn.endedTs ?? turn.startedTs)}`}
                  {files.length > 0 ? ` · ${files.length} file${files.length === 1 ? "" : "s"}` : ""}
                </div>
              </div>
              <span className={`task-cockpit-turn-status ${turn.status}`}>{turn.status === "in_progress" ? "live" : "done"}</span>
            </div>
            {shouldShowPromptPreview(turn.promptPreview) ? <div className="task-cockpit-turn-prompt">{turn.promptPreview}</div> : null}
            <div className="task-cockpit-turn-files">
              {files.length > 0 ? files.map((file) => {
                const isSelected = selected?.turnId === turn.turnId && selected.path === file.path;
                return (
                  <div key={`${turn.turnId}:${file.path}`} className={`task-cockpit-turn-file${isSelected ? " selected" : ""}`}>
                    <button className="task-cockpit-turn-file-main" onClick={() => onSelect({ turnId: turn.turnId, path: file.path })}>
                      <span className="task-cockpit-turn-file-path">{workspaceRelativePath(file.path, workspaceRoot)}</span>
                      <span className="task-cockpit-turn-file-meta">
                        {file.edits.length > 0 ? `${file.edits.length} edit${file.edits.length === 1 ? "" : "s"}` : "touched"} · {relativeTime(file.lastEditTs)}
                      </span>
                    </button>
                    <div className="task-cockpit-turn-file-actions">
                      <button className="secondary-button compact-button icon-button" onClick={() => onRevealFile(file.path)} title="Reveal file">
                        📁
                      </button>
                      {file.edits.length > 0 ? (
                        <button
                          className="secondary-button compact-button"
                          onClick={() => onOpenAgentDiffTab(file.path, file.edits)}
                          title="Open diff in a tab"
                        >
                          ↗
                        </button>
                      ) : null}
                    </div>
                  </div>
                );
              }) : <div className="task-cockpit-turn-empty">No file edits captured for this turn.</div>}
            </div>
          </article>
        );
      })}
    </div>
  );
}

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

function CockpitDiffPane({
  selection,
  turns,
}: {
  selection: CockpitDiffSelection | null;
  turns: CockpitTurn[];
}) {
  const selectedFile = useMemo(() => {
    if (!selection) return null;
    const turn = turns.find((candidate) => candidate.turnId === selection.turnId);
    const file = turn?.files[selection.path];
    return turn && file ? { turn, file } : null;
  }, [selection, turns]);
  const edits = selectedFile?.file.edits ?? [];
  const [selectedEditIdx, setSelectedEditIdx] = useState<number | "total">(0);
  const [windowStart, setWindowStart] = useState(0);
  const prevEditKeyRef = useRef<string>("");

  useEffect(() => {
    const key = `${selection?.turnId ?? "none"}:${selection?.path ?? "none"}:${edits.length}`;
    if (key === prevEditKeyRef.current) return;
    prevEditKeyRef.current = key;
    setSelectedEditIdx(edits.length > 1 ? "total" : 0);
    setWindowStart(Math.max(0, edits.length - INLINE_DIFF_WINDOW));
  }, [selection?.path, selection?.turnId, edits.length]);

  if (!selection || !selectedFile) {
    return <EmptyState title="Pick a file" body="Select a file from a turn to inspect its diff here." />;
  }

  if (edits.length === 0) {
    return <EmptyState title="No inline diff" body="This file was captured as touched, but no before/after diff payload is available for the selected turn." />;
  }

  const windowEnd = Math.min(windowStart + INLINE_DIFF_WINDOW, edits.length);
  const visibleEdits = edits.slice(windowStart, windowEnd);
  const olderCount = windowStart;
  const newerCount = edits.length - windowEnd;
  const original = selectedEditIdx === "total" ? (edits[0]?.before ?? "") : (edits[selectedEditIdx as number]?.before ?? "");
  const modified = selectedEditIdx === "total" ? (edits[edits.length - 1]?.after ?? "") : (edits[selectedEditIdx as number]?.after ?? "");

  return (
    <div className="task-cockpit-diff-pane">
      <div className="task-cockpit-diff-meta">
        <div>
          <div className="task-cockpit-diff-title">{selectedFile.file.path.split("/").pop() ?? selectedFile.file.path}</div>
          <div className="task-cockpit-diff-subtitle">{workspaceRelativePath(selectedFile.file.path, null)} · turn {formatTurnClock(selectedFile.turn.startedTs)}</div>
        </div>
      </div>
      <div className="agent-diff-edit-tabs">
        {olderCount > 0 ? (
          <button className="agent-diff-overflow" onClick={() => setWindowStart(Math.max(0, windowStart - INLINE_DIFF_WINDOW))}>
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
          <button className="agent-diff-overflow" onClick={() => setWindowStart(Math.min(Math.max(0, edits.length - INLINE_DIFF_WINDOW), windowStart + INLINE_DIFF_WINDOW))}>
            +{newerCount} newer ►
          </button>
        ) : null}
        {edits.length > 1 ? (
          <button className={`agent-diff-edit-tab total${selectedEditIdx === "total" ? " active" : ""}`} onClick={() => setSelectedEditIdx("total")}>
            ∑ total
          </button>
        ) : null}
      </div>
      <div className="editor-pane diff-editor-pane">
        <DiffEditor
          key={cockpitDiffKey(selection!.turnId, selectedEditIdx, selection!.path)}
          height="100%"
          original={original}
          modified={modified}
          {...cockpitDiffModelPaths(selection!.turnId, selectedEditIdx, selection!.path)}
          language={inferLanguage(selectedFile.file.path)}
          theme="vs-dark"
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
          }}
        />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// TaskCockpitPane — the main live cockpit surface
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
  epic: import("./types").EpicSummary | null;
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
          <TurnTimeline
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
