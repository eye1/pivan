import { useEffect, useMemo, useRef, useState } from "react";
import { DiffEditor } from "@monaco-editor/react";
import type { EditRecord, OpenTab, ParsedChecklistDocument, ParsedChecklistItem, ParsedTraceDocument, ParsedTraceEntry, TaskSummary, TouchedFile } from "./types";
import {
  buildNewestFirstTraceEntries,
  inferLanguage,
  isChecklistPath,
  isTracePath,
  normalizeChecklistHeading,
  parseChecklistDocument,
  parseTraceDocument,
  parseTraceEntryHeading,
  prioritizeIncompleteItems,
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
        return (
          <li key={`${item.text}-${index}`} className={item.checked === true ? "checklist-item done" : "checklist-item"}>
            <div className="checklist-item-row">
              <span className={`checklist-check ${toneClass}`}>{item.checked === true ? "✓" : item.checked === false ? "•" : "—"}</span>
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

function extractPhaseLabel(text: string): string | null {
  const match = text.match(/^\*{0,2}Phase\s+([^\s*—–-]+)/i);
  return match?.[1] ?? null;
}

export function ChecklistPhaseCard({ item, index }: { item: ParsedChecklistItem; index: number }) {
  const progress = summarizeChecklistItems(item.children.length > 0 ? item.children : [item]);
  const isDone = progress.total > 0 && progress.checked === progress.total;
  const phaseLabel = extractPhaseLabel(item.text) ?? (item.sourceIndex !== undefined ? String(item.sourceIndex + 1) : String(index + 1));
  return (
    <div className={isDone ? "phase-card done" : "phase-card"}>
      <div className="phase-card-header">
        <div>
          <div className="phase-index">Phase {phaseLabel}</div>
          <div className="phase-title">{item.text}</div>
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

    return (
      <section key={section.heading} className="checklist-panel checklist-markdown-panel">
        <div className="checklist-panel-title">{section.heading}</div>
        <MarkdownContent tab={tab} content={section.body} onOpenMarkdownLink={onOpenMarkdownLink} />
      </section>
    );
  };

  const deferredTopBlock =
    mode === "cockpit"
      ? [introSection, ...document.sections.filter((s) => !isStructuredSection(s)).map(renderSection)].filter(Boolean)
      : [];
  const mainSections =
    mode === "cockpit"
      ? document.sections.filter(isStructuredSection)
      : document.sections;

  return (
    <div className="markdown-preview checklist-structured-preview">
      {mode === "natural" ? introSection : null}
      {mainSections.map(renderSection)}
      {mode === "cockpit" ? deferredTopBlock : null}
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
}: {
  tab: OpenTab;
  isWhatsLeftExpanded: boolean;
  onToggleWhatsLeft: () => void;
  onOpenMarkdownLink: (href: string | undefined) => void;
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
    <div className="markdown-preview">
      <MarkdownContent tab={tab} content={tab.content} onOpenMarkdownLink={onOpenMarkdownLink} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// AgentActivityStrip
// ---------------------------------------------------------------------------

const INLINE_DIFF_WINDOW = 5;
const MINI_DIFF_CONTEXT = 3;

type DiffLine = { type: "context" | "removed" | "added"; text: string };

function computeMiniDiffLines(before: string, after: string): DiffLine[] {
  const a = before === "" ? [] : before.split("\n");
  const b = after === "" ? [] : after.split("\n");

  // Find common prefix length
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;

  // Find common suffix length (not overlapping prefix)
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;

  const lines: DiffLine[] = [];

  // Context before the change
  const ctxStart = Math.max(0, pre - MINI_DIFF_CONTEXT);
  for (let i = ctxStart; i < pre; i++) lines.push({ type: "context", text: a[i] });

  // Removed lines
  for (let i = pre; i < a.length - suf; i++) lines.push({ type: "removed", text: a[i] });

  // Added lines
  for (let i = pre; i < b.length - suf; i++) lines.push({ type: "added", text: b[i] });

  // Context after the change (from b — these lines exist in the result)
  const ctxAfterStart = b.length - suf;
  const ctxAfterEnd = Math.min(b.length, ctxAfterStart + MINI_DIFF_CONTEXT);
  for (let i = ctxAfterStart; i < ctxAfterEnd; i++) lines.push({ type: "context", text: b[i] });

  return lines;
}

function MiniDiff({ before, after }: { before: string; after: string }) {
  const lines = computeMiniDiffLines(before, after);
  if (lines.length === 0) return <div className="mini-diff-empty">no changes</div>;
  return (
    <pre className="mini-diff">
      {lines.map((line, idx) => (
        <div key={idx} className={`mini-diff-line mini-diff-${line.type}`}>
          <span className="mini-diff-gutter">
            {line.type === "removed" ? "−" : line.type === "added" ? "+" : " "}
          </span>
          {line.text}
        </div>
      ))}
    </pre>
  );
}

export function AgentActivityStrip({
  workspaceRoot,
  editingNowPath,
  touchedFiles,
  onRevealFile,
  expanded,
  onToggleExpanded,
}: {
  workspaceRoot: string | null;
  editingNowPath: string | null;
  touchedFiles: TouchedFile[];
  onRevealFile: (path: string) => void;
  expanded: boolean;
  onToggleExpanded: () => void;
}) {
  const [activeDiffPath, setActiveDiffPath] = useState<string | null>(null);
  const [selectedEditIdx, setSelectedEditIdx] = useState<number | "total">(0);
  const [windowStart, setWindowStart] = useState(0);

  const activeDiffFile = touchedFiles.find((f) => f.path === activeDiffPath) ?? null;

  const prevEditsLengthRef = useRef<number>(activeDiffFile?.edits.length ?? 0);
  useEffect(() => {
    const newLength = activeDiffFile?.edits.length ?? 0;
    if (activeDiffFile && newLength > prevEditsLengthRef.current) {
      setSelectedEditIdx(newLength - 1);
      setWindowStart(Math.max(0, newLength - INLINE_DIFF_WINDOW));
    }
    prevEditsLengthRef.current = newLength;
  }, [activeDiffFile?.edits.length]);

  function handleDiffClick(f: TouchedFile) {
    if (activeDiffPath === f.path) { setActiveDiffPath(null); return; }
    setActiveDiffPath(f.path);
    setSelectedEditIdx(f.edits.length - 1);
    setWindowStart(Math.max(0, f.edits.length - INLINE_DIFF_WINDOW));
  }

  if (!editingNowPath && touchedFiles.length === 0) return null;

  const rel = (p: string) => workspaceRelativePath(p, workspaceRoot);

  return (
    <div className="agent-activity-strip">
      <div className="agent-activity-primary-row">
        {editingNowPath ? (
          <>
            <span className="agent-activity-dot pulsing" />
            <button className="agent-activity-file-link" onClick={() => onRevealFile(editingNowPath)}>
              {rel(editingNowPath)}
            </button>
          </>
        ) : (
          <span className="agent-activity-idle">idle</span>
        )}
        {touchedFiles.length > 0 && (
          <button className="agent-activity-count-badge" onClick={onToggleExpanded}>
            +{touchedFiles.length} touched {expanded ? "▾" : "▸"}
          </button>
        )}
      </div>
      {expanded && (
        <ul className="agent-activity-file-list">
          {touchedFiles.slice(0, 6).map((f) => (
            <li key={f.path}>
              <button className="agent-activity-file-link" onClick={() => onRevealFile(f.path)}>
                {rel(f.path)}
              </button>
              <span className="agent-activity-timestamp">{relativeTime(f.ts)}</span>
              {f.edits.length > 0 && (
                <button
                  className={`agent-activity-diff-btn${activeDiffPath === f.path ? " active" : ""}`}
                  onClick={() => handleDiffClick(f)}
                >
                  {f.edits.length} {f.edits.length === 1 ? "edit" : "edits"} {activeDiffPath === f.path ? "▾" : "↗"}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {activeDiffFile && (() => {
        const edits: EditRecord[] = activeDiffFile.edits;
        const windowEnd = Math.min(windowStart + INLINE_DIFF_WINDOW, edits.length);
        const visibleEdits = edits.slice(windowStart, windowEnd);
        const olderCount = windowStart;
        const newerCount = edits.length - windowEnd;
        const original = selectedEditIdx === "total" ? (edits[0]?.before ?? "") : (edits[selectedEditIdx as number]?.before ?? "");
        const modified = selectedEditIdx === "total" ? (edits[edits.length - 1]?.after ?? "") : (edits[selectedEditIdx as number]?.after ?? "");
        return (
          <div className="cockpit-inline-diff">
            <div className="cockpit-inline-diff-header">
              <div className="agent-diff-edit-tabs">
                {olderCount > 0 && (
                  <button className="agent-diff-overflow" onClick={() => setWindowStart(Math.max(0, windowStart - INLINE_DIFF_WINDOW))}>
                    ◄ +{olderCount} older
                  </button>
                )}
                {visibleEdits.map((e, i) => {
                  const absIdx = windowStart + i;
                  return (
                    <button
                      key={absIdx}
                      className={`agent-diff-edit-tab${selectedEditIdx === absIdx ? " active" : ""}`}
                      onClick={() => setSelectedEditIdx(absIdx)}
                    >
                      edit {absIdx + 1} · {relativeTime(e.ts)}
                    </button>
                  );
                })}
                {newerCount > 0 && (
                  <button className="agent-diff-overflow" onClick={() => setWindowStart(Math.min(edits.length - INLINE_DIFF_WINDOW, windowStart + INLINE_DIFF_WINDOW))}>
                    +{newerCount} newer ►
                  </button>
                )}
                {edits.length > 1 && (
                  <button
                    className={`agent-diff-edit-tab total${selectedEditIdx === "total" ? " active" : ""}`}
                    onClick={() => setSelectedEditIdx("total")}
                  >
                    ∑ total
                  </button>
                )}
              </div>
              <button className="cockpit-inline-diff-close" onClick={() => setActiveDiffPath(null)}>×</button>
            </div>
            <DiffEditor
              height="220px"
              original={original}
              modified={modified}
              language={inferLanguage(activeDiffFile.path)}
              theme="vs-dark"
              onMount={(editor) => {
                editor.onDidUpdateDiff(() => {
                  const changes = editor.getLineChanges();
                  if (changes && changes.length > 0) {
                    editor.getModifiedEditor().revealLineInCenter(changes[0].modifiedStartLineNumber || 1);
                  }
                });
              }}
              options={{
                readOnly: true,
                renderSideBySide: false,
                hideUnchangedRegions: { enabled: true },
                minimap: { enabled: false },
                scrollbar: { verticalScrollbarSize: 4, horizontalScrollbarSize: 4, useShadows: false },
                overviewRulerLanes: 0,
                hideCursorInOverviewRuler: true,
                fontSize: 12,
                automaticLayout: true,
              }}
            />
          </div>
        );
      })()}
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
  touchedFiles,
  onRevealFile,
  isActivityExpanded,
  onToggleActivityExpanded,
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
  touchedFiles: TouchedFile[];
  onRevealFile: (path: string) => void;
  isActivityExpanded: boolean;
  onToggleActivityExpanded: () => void;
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

  return (
    <div className="task-cockpit-surface">
      <section className="task-cockpit-header">
        <div className="task-cockpit-title-block">
          <div className="task-cockpit-eyebrow">
            Live task cockpit{epic ? <span className="task-cockpit-epic-chip">{epic.id}</span> : null}
          </div>
          <div className="task-cockpit-title-row">
            <div
            className="task-cockpit-title"
          >
            {task ? `${task.id} — ${task.slug}` : "No live task"}
          </div>
            {task ? <TaskStatusCockpitMeta task={task} /> : null}
          </div>
        </div>
        <div className="task-cockpit-actions">
          <button className="secondary-button compact-button" onClick={() => onOpenTaskArtifact("checklist.md")} disabled={!task}>☑ Checklist</button>
          <button className="secondary-button compact-button" onClick={() => onOpenTaskArtifact("plan.md")} disabled={!task?.latestVersion}>📝 Plan</button>
          <button className="secondary-button compact-button" onClick={() => onOpenTaskArtifact("trace.md")} disabled={!task?.latestVersion}>🕘 Trace</button>
          <button className="secondary-button compact-button" onClick={() => onOpenTaskArtifact("reveal")} disabled={!task}>📁 Reveal</button>
        </div>
      </section>

      <AgentActivityStrip
        workspaceRoot={workspaceRoot}
        editingNowPath={editingNowPath}
        touchedFiles={touchedFiles}
        onRevealFile={onRevealFile}
        expanded={isActivityExpanded}
        onToggleExpanded={onToggleActivityExpanded}
      />

      <div className="task-cockpit-grid">
        <section className="task-cockpit-column">
          <div className="task-cockpit-column-header">
            <div className="checklist-panel-eyebrow">State</div>
            <div className="checklist-panel-title">Checklist</div>
          </div>
          {!task || !checklistTab || !structuredChecklist ? (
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
          )}
        </section>

        <section className="task-cockpit-column">
          <div className="task-cockpit-column-header">
            <div className="checklist-panel-eyebrow">History</div>
            <div className="checklist-panel-title">Trace</div>
          </div>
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
      </div>
    </div>
  );
}
