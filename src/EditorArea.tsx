import { useState } from "react";
import Editor, { DiffEditor } from "@monaco-editor/react";
import type { EditRecord, MarkdownMode, OpenTab, SidebarView, TaskSummary, TouchedFile, WorkspaceSummary } from "./types";
import { findTaskForPath, inferLanguage } from "./parsers";
import { CopyToast, EmptyState } from "./components";
import { TaskCockpitPane, MarkdownPreviewPane } from "./TaskCockpitPane";

// ---------------------------------------------------------------------------
// AgentDiffViewer
// ---------------------------------------------------------------------------

const DIFF_WINDOW_SIZE = 5;

function relativeTime(ts: number): string {
  const secs = Math.floor((Date.now() - ts) / 1000);
  if (secs < 5) return "just now";
  if (secs < 60) return `${secs}s ago`;
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  return `${Math.floor(mins / 60)}h ago`;
}

export function AgentDiffViewer({
  tab,
  onSelectEdit,
  onShiftWindow,
}: {
  tab: OpenTab;
  onSelectEdit: (idx: number | "total") => void;
  onShiftWindow: (delta: number) => void;
}) {
  const edits: EditRecord[] = tab.agentDiffEdits ?? [];
  const selectedEditIndex = tab.agentDiffSelectedIndex ?? edits.length - 1;
  const windowStart = tab.agentDiffWindowStart ?? Math.max(0, edits.length - DIFF_WINDOW_SIZE);
  const windowEnd = Math.min(windowStart + DIFF_WINDOW_SIZE, edits.length);
  const visibleEdits = edits.slice(windowStart, windowEnd);
  const olderCount = windowStart;
  const newerCount = edits.length - windowEnd;

  const original =
    selectedEditIndex === "total"
      ? (edits[0]?.before ?? "")
      : (edits[selectedEditIndex as number]?.before ?? "");
  const modified =
    selectedEditIndex === "total"
      ? (edits[edits.length - 1]?.after ?? "")
      : (edits[selectedEditIndex as number]?.after ?? "");

  return (
    <div className="agent-diff-viewer">
      <div className="agent-diff-edit-tabs">
        {olderCount > 0 && (
          <button className="agent-diff-overflow" onClick={() => onShiftWindow(-DIFF_WINDOW_SIZE)}>
            ◄ +{olderCount} older
          </button>
        )}
        {visibleEdits.map((e, i) => {
          const absIdx = windowStart + i;
          return (
            <button
              key={absIdx}
              className={`agent-diff-edit-tab${selectedEditIndex === absIdx ? " active" : ""}`}
              onClick={() => onSelectEdit(absIdx)}
            >
              edit {absIdx + 1} · {relativeTime(e.ts)}
            </button>
          );
        })}
        {newerCount > 0 && (
          <button className="agent-diff-overflow" onClick={() => onShiftWindow(DIFF_WINDOW_SIZE)}>
            +{newerCount} newer ►
          </button>
        )}
        {edits.length > 1 && (
          <button
            className={`agent-diff-edit-tab total${selectedEditIndex === "total" ? " active" : ""}`}
            onClick={() => onSelectEdit("total")}
          >
            ∑ total
          </button>
        )}
      </div>
      <div className="editor-pane diff-editor-pane">
        <DiffEditor
          height="100%"
          original={original}
          modified={modified}
          language={inferLanguage(tab.path)}
          theme="vs-dark"
          options={{
            readOnly: true,
            renderSideBySide: true,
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
// DiffViewerPane
// ---------------------------------------------------------------------------

export function DiffViewerPane({
  selectedDiffPath,
  diffContent,
  diffNotice,
  isLoadingDiff,
}: {
  selectedDiffPath: string | null;
  diffContent: { original: string; modified: string } | null;
  diffNotice: string | null;
  isLoadingDiff: boolean;
}) {
  return isLoadingDiff ? (
    <EmptyState title="Loading diff" body="Preparing HEAD vs working-tree comparison…" />
  ) : selectedDiffPath && diffContent ? (
    <div className="diff-viewer-pane">
      <div className="diff-meta-row">
        <span className="tree-meta">{selectedDiffPath}</span>
        {diffNotice ? <span className="muted-note">{diffNotice}</span> : null}
      </div>
      <div className="editor-pane diff-editor-pane">
        <DiffEditor
          height="100%"
          original={diffContent.original}
          modified={diffContent.modified}
          language={inferLanguage(selectedDiffPath)}
          theme="vs-dark"
          options={{
            readOnly: true,
            renderSideBySide: true,
            minimap: { enabled: false },
            scrollbar: {
              verticalScrollbarSize: 6,
              horizontalScrollbarSize: 6,
              useShadows: false,
            },
            overviewRulerLanes: 0,
            hideCursorInOverviewRuler: true,
            fontSize: 13,
            automaticLayout: true,
          }}
        />
      </div>
    </div>
  ) : (
    <EmptyState title="Pick a changed file" body="Select a file from the left to inspect its diff against HEAD." />
  );
}

// ---------------------------------------------------------------------------
// EditorHandlers
// ---------------------------------------------------------------------------

export type EditorHandlers = {
  onCloseTab: (tabId: string) => void;
  onSelectTab: (tabId: string) => void;
  onEditorChange: (value: string | undefined) => void;
  onMarkdownLinkClick: (tab: OpenTab, href: string | undefined) => void;
  onOpenTaskArtifact: (task: TaskSummary, fileName: string) => void;
  onRevealTask: (taskPath: string) => void;
  onOpenFile: (fileName: string, source: "project") => Promise<void>;
  onRefreshTab: () => void;
};

// ---------------------------------------------------------------------------
// EditorArea — tab bar + editor / preview / cockpit / diff / welcome
// ---------------------------------------------------------------------------

export function EditorArea({
  sidebarView,
  openTabs,
  activeTabId,
  activeTab,
  markdownMode,
  setMarkdownMode,
  isWhatsLeftExpanded,
  setIsWhatsLeftExpanded,
  isActivityExpanded,
  setIsActivityExpanded,
  selectedDiffPath,
  diffContent,
  diffNotice,
  isLoadingDiff,
  workspace,
  editingNowPath,
  touchedFiles,
  onRevealFile,
  handlers,
}: {
  sidebarView: SidebarView;
  openTabs: OpenTab[];
  activeTabId: string | null;
  activeTab: OpenTab | undefined;
  markdownMode: MarkdownMode;
  setMarkdownMode: React.Dispatch<React.SetStateAction<MarkdownMode>>;
  isWhatsLeftExpanded: boolean;
  setIsWhatsLeftExpanded: React.Dispatch<React.SetStateAction<boolean>>;
  isActivityExpanded: boolean;
  setIsActivityExpanded: React.Dispatch<React.SetStateAction<boolean>>;
  selectedDiffPath: string | null;
  diffContent: { original: string; modified: string } | null;
  diffNotice: string | null;
  isLoadingDiff: boolean;
  workspace: WorkspaceSummary | null;
  editingNowPath: string | null;
  touchedFiles: TouchedFile[];
  onRevealFile: (filePath: string) => void;
  onShowDiff: (file: TouchedFile) => void;
  onUpdateAgentDiffTab: (tabId: string, patch: Partial<Pick<OpenTab, "agentDiffSelectedIndex" | "agentDiffWindowStart">>) => void;
  handlers: EditorHandlers;
}) {
  const [copyToast, setCopyToast] = useState<string | null>(null);

  const handleCopyTaskCommand = (() => {
    if (!activeTab?.cockpitTaskPath || !workspace) return undefined;
    const resolved = findTaskForPath(workspace, activeTab.cockpitTaskPath);
    if (!resolved?.task || !resolved?.epic) return undefined;
    const { task, epic } = resolved;
    return () => {
      const cmd = `/rh-task ${epic.id}/${task.id}`;
      navigator.clipboard.writeText(cmd).catch(() => {});
      setCopyToast(`Copied: ${cmd}`);
    };
  })();

  return (
    <section className="panel editor-panel">
      <div className="panel-header editor-tabs">
        {sidebarView === "diff" && activeTab?.source !== "task-cockpit" ? null : (
          <>
            <div className="tab-strip grow">
              {openTabs.length > 0 ? (
                openTabs.map((tab) => (
                  <button
                    key={tab.id}
                    className={activeTabId === tab.id ? "tab active closable-tab" : "tab closable-tab"}
                    onClick={() => {
                      handlers.onSelectTab(tab.id);
                      if (tab.source === "task-cockpit") {
                        setMarkdownMode("preview");
                      }
                    }}
                  >
                    <span>{tab.name}</span>
                    <span
                      className="close-x"
                      onClick={(event) => {
                        event.stopPropagation();
                        handlers.onCloseTab(tab.id);
                      }}
                    >
                      ×
                    </span>
                  </button>
                ))
              ) : (
                <div className="tab active">Welcome</div>
              )}
            </div>

            {activeTab?.isMarkdown && activeTab.source !== "task-cockpit" ? (
              <div className="tab-strip">
                {(activeTab.isReadOnly ? (["preview"] as MarkdownMode[]) : (["source", "preview", "split"] as MarkdownMode[])).map((mode) => (
                  <button
                    key={mode}
                    className={markdownMode === mode ? "tab active" : "tab"}
                    onClick={() => setMarkdownMode(mode)}
                  >
                    {mode}
                  </button>
                ))}
              </div>
            ) : null}
            {(activeTab?.isMarkdown || activeTab?.source === "task-cockpit") ? (
              <div className="tab-strip">
                <button className="tab" onClick={handlers.onRefreshTab} title="Refresh content">↺</button>
              </div>
            ) : null}
          </>
        )}
      </div>

      <div className="panel-body editor-surface">
        {sidebarView === "diff" && activeTab?.source !== "task-cockpit" ? (
          <DiffViewerPane
            selectedDiffPath={selectedDiffPath}
            diffContent={diffContent}
            diffNotice={diffNotice}
            isLoadingDiff={isLoadingDiff}
          />
        ) : activeTab ? (
          activeTab.source === "task-cockpit" ? (
            <TaskCockpitPane
              task={activeTab.cockpitTaskPath && workspace ? findTaskForPath(workspace, activeTab.cockpitTaskPath)?.task ?? null : null}
              epic={activeTab.cockpitTaskPath && workspace ? findTaskForPath(workspace, activeTab.cockpitTaskPath)?.epic ?? null : null}
              checklistPath={activeTab.cockpitChecklistPath ?? null}
              checklistContent={activeTab.cockpitChecklistContent ?? ""}
              tracePath={activeTab.cockpitTracePath ?? null}
              traceContent={activeTab.cockpitTraceContent ?? null}
              isWhatsLeftExpanded={isWhatsLeftExpanded}
              onToggleWhatsLeft={() => setIsWhatsLeftExpanded((current) => !current)}
              onOpenMarkdownLink={(path, href) => {
                handlers.onMarkdownLinkClick({ ...activeTab, path }, href);
              }}
              onOpenTaskArtifact={(fileName) => {
                const cockpitTask = activeTab.cockpitTaskPath && workspace ? findTaskForPath(workspace, activeTab.cockpitTaskPath)?.task ?? null : null;
                if (!cockpitTask) {
                  return;
                }
                if (fileName === "reveal") {
                  handlers.onRevealTask(cockpitTask.path);
                  return;
                }
                handlers.onOpenTaskArtifact(cockpitTask, fileName);
              }}
              workspaceRoot={workspace?.root ?? null}
              editingNowPath={editingNowPath}
              touchedFiles={touchedFiles}
              onRevealFile={onRevealFile}
              onShowDiff={onShowDiff}
              isActivityExpanded={isActivityExpanded}
              onToggleActivityExpanded={() => setIsActivityExpanded((v) => !v)}
              onCopyTaskCommand={handleCopyTaskCommand}
            />
          ) : activeTab.tabType === "agent-diff" ? (
            <AgentDiffViewer
              tab={activeTab}
              onSelectEdit={(idx) => onUpdateAgentDiffTab(activeTab.id, { agentDiffSelectedIndex: idx })}
              onShiftWindow={(delta) => {
                const edits = activeTab.agentDiffEdits ?? [];
                const current = activeTab.agentDiffWindowStart ?? Math.max(0, edits.length - DIFF_WINDOW_SIZE);
                const next = Math.max(0, Math.min(edits.length - DIFF_WINDOW_SIZE, current + delta));
                onUpdateAgentDiffTab(activeTab.id, { agentDiffWindowStart: next });
              }}
            />
          ) : activeTab.isImage ? (
            <div className="image-preview-surface">
              {activeTab.imageUrl ? (
                <img className="image-preview" src={activeTab.imageUrl} alt={activeTab.name} />
              ) : (
                <EmptyState title="Image unavailable" body="The image preview could not be prepared." />
              )}
            </div>
          ) : activeTab.isMarkdown ? (
            <div className={markdownMode === "split" ? "markdown-layout split" : "markdown-layout"}>
              {markdownMode !== "preview" ? (
                <div className="editor-pane markdown-pane">
                  <Editor
                    height="100%"
                    defaultLanguage={activeTab.language}
                    language={activeTab.language}
                    value={activeTab.content}
                    theme="vs-dark"
                    onChange={handlers.onEditorChange}
                    options={{
                      minimap: { enabled: false },
                      scrollbar: {
                        verticalScrollbarSize: 6,
                        horizontalScrollbarSize: 6,
                        useShadows: false,
                      },
                      overviewRulerLanes: 0,
                      hideCursorInOverviewRuler: true,
                      fontSize: 13,
                      wordWrap: "on",
                      automaticLayout: true,
                      readOnly: activeTab.isReadOnly,
                    }}
                  />
                </div>
              ) : null}

              {markdownMode !== "source" ? (
                <MarkdownPreviewPane
                  tab={activeTab}
                  isWhatsLeftExpanded={isWhatsLeftExpanded}
                  onToggleWhatsLeft={() => setIsWhatsLeftExpanded((current) => !current)}
                  onOpenMarkdownLink={(href) => {
                    handlers.onMarkdownLinkClick(activeTab, href);
                  }}
                />
              ) : null}
            </div>
          ) : (
            <div className="editor-pane">
              <Editor
                height="100%"
                defaultLanguage={activeTab.language}
                language={activeTab.language}
                value={activeTab.content}
                theme="vs-dark"
                onChange={handlers.onEditorChange}
                options={{
                  minimap: { enabled: false },
                  scrollbar: {
                    verticalScrollbarSize: 6,
                    horizontalScrollbarSize: 6,
                    useShadows: false,
                  },
                  overviewRulerLanes: 0,
                  hideCursorInOverviewRuler: true,
                  fontSize: 13,
                  automaticLayout: true,
                  readOnly: activeTab.isReadOnly,
                }}
              />
            </div>
          )
        ) : (
          <div className="welcome-grid minimal-welcome">
            <div className="content-card welcome-hero-card minimal-welcome-card">
              <div className="hero-title">RepoHub GUI</div>
              <p>
                An <strong>AI-operated execution workspace</strong> for planning, running, and tracking structured work in files.
              </p>
              <p>
                <strong>KISS — no fancy tools, just paper.</strong> The operator sets direction. The harness holds state. The model executes. Plan in <code>plan.md</code>, log in <code>trace.md</code>, track in <code>checklist.md</code>. State lives in files. Git ties it together.
              </p>
              <ul className="welcome-bullet-list">
                <li>Think <strong>expedition map</strong>, <strong>field notebook</strong>, <strong>aviation checklist</strong>, <strong>post-flight review</strong>.</li>
                <li><strong>Tasks</strong> expose the working state instead of hiding it behind tool magic.</li>
                <li><strong>Files</strong> keep the workspace direct and editable.</li>
                <li><strong>Terminal</strong> is the operating surface for <code>/rh-task</code>, <code>/rh-checkpoint</code>, and the harness flow.</li>
                <li><strong>Cockpit</strong> is the main live-follow surface for the active terminal session, showing the task state when one is known.</li>
              </ul>
              <div className="artifact-actions compact-actions welcome-actions">
                <button className="text-link-button" onClick={() => void handlers.onOpenFile("README.md", "project")}>Open README.md</button>
                <button className="text-link-button" onClick={() => void handlers.onOpenFile("SETUP.md", "project")}>Open SETUP.md</button>
              </div>
            </div>
          </div>
        )}
      </div>
      <CopyToast message={copyToast} onClear={() => setCopyToast(null)} />
    </section>
  );
}
