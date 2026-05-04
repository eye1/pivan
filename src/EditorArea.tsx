import { useMemo } from "react";
import Editor, { DiffEditor } from "@monaco-editor/react";
import type { AgentStatus, CockpitDiffSelection, CockpitTurn, EditRecord, MarkdownMode, OpenTab, SidebarView, TaskSummary, WorkspaceSummary } from "./types";
import { findTaskForPath, inferLanguage } from "./parsers";
import { EmptyState } from "./components";
import { TaskCockpitPane, MarkdownPreviewPane } from "./TaskCockpitPane";
import { relativeTime } from "./utils";

// ---------------------------------------------------------------------------
// AgentDiffViewer
// ---------------------------------------------------------------------------

const DIFF_WINDOW_SIZE = 5;

export function agentDiffKey(tabId: string, editIdx: number | "total"): string {
  return `${tabId}:${String(editIdx)}`;
}

export function agentDiffModelPaths(tabId: string, editIdx: number | "total") {
  const segment = `${tabId}/${String(editIdx)}`;
  return {
    originalModelPath: `agent-diff-original://${segment}`,
    modifiedModelPath: `agent-diff-modified://${segment}`,
  };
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
          key={agentDiffKey(tab.id, selectedEditIndex)}
          height="100%"
          original={original}
          modified={modified}
          {...agentDiffModelPaths(tab.id, selectedEditIndex)}
          language={inferLanguage(tab.path)}
          theme="vs-dark"
          options={{
            readOnly: true,
            renderSideBySide: true,
            hideUnchangedRegions: { enabled: true },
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
  diffPatch,
  diffNotice,
  contextLines,
  isLoadingDiff,
  onContextChange,
}: {
  selectedDiffPath: string | null;
  diffPatch: string | null;
  diffNotice: string | null;
  contextLines: number;
  isLoadingDiff: boolean;
  onContextChange: (delta: number) => void;
}) {
  return isLoadingDiff ? (
    <EmptyState title="Loading diff" body="Preparing HEAD vs working-tree comparison…" />
  ) : selectedDiffPath ? (
    <div className="diff-viewer-pane">
      <div className="diff-meta-row">
        <span className="tree-meta">{selectedDiffPath}</span>
        <span className="diff-context-controls">
          <button className="diff-context-btn" onClick={() => onContextChange(-3)} title="Less context">−</button>
          <span className="diff-context-label">{contextLines}L ctx</span>
          <button className="diff-context-btn" onClick={() => onContextChange(3)} title="More context">+</button>
        </span>
        {diffNotice ? <span className="muted-note">{diffNotice}</span> : null}
      </div>
      <div className="editor-pane diff-editor-pane">
        {diffPatch ? (
          <Editor
            height="100%"
            value={diffPatch}
            language="diff"
            theme="vs-dark"
            options={{
              readOnly: true,
              minimap: { enabled: false },
              scrollbar: { verticalScrollbarSize: 6, horizontalScrollbarSize: 6, useShadows: false },
              overviewRulerLanes: 0,
              fontSize: 13,
              automaticLayout: true,
              wordWrap: "off",
              lineNumbers: "off",
              folding: false,
              renderLineHighlight: "none",
            }}
          />
        ) : (
          <EmptyState title="No changes" body="File matches HEAD — no diff to show." />
        )}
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
  sidebarView: _sidebarView,
  openTabs,
  activeTabId,
  activeTab,
  markdownMode,
  setMarkdownMode,
  isWhatsLeftExpanded,
  setIsWhatsLeftExpanded,
  isCockpitRailExpanded,
  setIsCockpitRailExpanded,
  activeCockpitRailPanel,
  setActiveCockpitRailPanel,
  selectedDiffPath,
  diffPatch,
  diffNotice,
  contextLines,
  isLoadingDiff,
  onContextChange,
  workspace,
  editingNowPath,
  turns,
  followHarness,
  autoCommitEnabled,
  liveAgentStatus,
  liveDiffAvailable,
  liveDiffEnabled,
  onToggleFollowHarness,
  onToggleAutoCommit,
  onToggleLiveDiff,
  cockpitDiffSelection,
  onSetCockpitDiffSelection,
  onRevealFile,
  onOpenAgentDiffTab,
  onUpdateAgentDiffTab,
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
  isCockpitRailExpanded: boolean;
  setIsCockpitRailExpanded: React.Dispatch<React.SetStateAction<boolean>>;
  activeCockpitRailPanel: "checklist" | "trace";
  setActiveCockpitRailPanel: React.Dispatch<React.SetStateAction<"checklist" | "trace">>;
  selectedDiffPath: string | null;
  diffPatch: string | null;
  diffNotice: string | null;
  contextLines: number;
  isLoadingDiff: boolean;
  onContextChange: (delta: number) => void;
  workspace: WorkspaceSummary | null;
  editingNowPath: string | null;
  turns: CockpitTurn[];
  followHarness: boolean;
  autoCommitEnabled: boolean;
  liveAgentStatus: AgentStatus;
  liveDiffAvailable: boolean;
  liveDiffEnabled: boolean;
  onToggleFollowHarness: () => void;
  onToggleAutoCommit: () => void;
  onToggleLiveDiff: () => void;
  cockpitDiffSelection: CockpitDiffSelection | null;
  onSetCockpitDiffSelection: (selection: CockpitDiffSelection | null) => void;
  onRevealFile: (filePath: string) => void;
  onOpenAgentDiffTab: (path: string, edits: EditRecord[]) => void;
  onUpdateAgentDiffTab: (tabId: string, patch: Partial<Pick<OpenTab, "agentDiffSelectedIndex" | "agentDiffWindowStart">>) => void;
  handlers: EditorHandlers;
}) {
  const cockpitTaskEntry = useMemo(
    () => (activeTab?.cockpitTaskPath && workspace ? findTaskForPath(workspace, activeTab.cockpitTaskPath) ?? null : null),
    [activeTab?.cockpitTaskPath, workspace],
  );
  const orderedTabs = useMemo(() => {
    const cockpitTabs = openTabs.filter((tab) => tab.id === "task-cockpit:live");
    const otherTabs = openTabs.filter((tab) => tab.id !== "task-cockpit:live");
    return [...cockpitTabs, ...otherTabs];
  }, [openTabs]);

  return (
    <section className="panel editor-panel">
      <div className="panel-header editor-tabs">
        <>
          <div className="tab-strip grow">
            {orderedTabs.length > 0 ? (
              orderedTabs.map((tab) => (
                <button
                  key={tab.id}
                  className={[
                    activeTabId === tab.id ? "tab active closable-tab" : "tab closable-tab",
                    tab.id === "task-cockpit:live" ? "cockpit-editor-tab" : "",
                    tab.tabType === "git-diff" ? "diff-editor-tab" : "",
                  ].filter(Boolean).join(" ")}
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
          {(activeTab?.isMarkdown || activeTab?.source === "task-cockpit" || activeTab?.tabType === "git-diff") ? (
            <div className="tab-strip">
              <button className="tab" onClick={handlers.onRefreshTab} title="Refresh content">↺</button>
            </div>
          ) : null}
        </>
      </div>

      <div className="panel-body editor-surface">
        {activeTab ? (
          activeTab.tabType === "agent-diff" ? (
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
          ) : activeTab.tabType === "git-diff" ? (
            <DiffViewerPane
              selectedDiffPath={selectedDiffPath}
              diffPatch={diffPatch}
              diffNotice={diffNotice}
              contextLines={contextLines}
              isLoadingDiff={isLoadingDiff}
              onContextChange={onContextChange}
            />
          ) : activeTab.source === "task-cockpit" ? (
            <TaskCockpitPane
              task={cockpitTaskEntry?.task ?? null}
              epic={cockpitTaskEntry?.epic ?? null}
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
                const cockpitTask = cockpitTaskEntry?.task ?? null;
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
              turns={turns}
              followHarness={followHarness}
              autoCommitEnabled={autoCommitEnabled}
              liveAgentStatus={liveAgentStatus}
              liveDiffAvailable={liveDiffAvailable}
              liveDiffEnabled={liveDiffEnabled}
              onToggleFollowHarness={onToggleFollowHarness}
              onToggleAutoCommit={onToggleAutoCommit}
              onToggleLiveDiff={onToggleLiveDiff}
              cockpitDiffSelection={cockpitDiffSelection}
              onSetCockpitDiffSelection={onSetCockpitDiffSelection}
              onRevealFile={onRevealFile}
              onOpenAgentDiffTab={onOpenAgentDiffTab}
              isCockpitRailExpanded={isCockpitRailExpanded}
              activeCockpitRailPanel={activeCockpitRailPanel}
              onToggleRailExpanded={() => setIsCockpitRailExpanded((current) => !current)}
              onSelectChecklistPanel={() => {
                setActiveCockpitRailPanel("checklist");
                setIsCockpitRailExpanded(true);
              }}
              onSelectTracePanel={() => {
                setActiveCockpitRailPanel("trace");
                setIsCockpitRailExpanded(true);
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
    </section>
  );
}
