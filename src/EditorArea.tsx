import { useEffect, useLayoutEffect, useMemo, useRef, useState, useCallback } from "react";
import { useAppDispatch, useAppSelector } from "./store/hooks";
import { selectCockpitTaskPath, selectCockpitChecklist, selectCockpitTrace } from "./store/selectors/cockpitSelectors";
import { saveTabContent } from "./store/thunks/tabsThunks";
import { tabMarkdownModeChanged, tabContentDirtied } from "./store/slices/tabsSlice";
import Editor, { DiffEditor, type OnMount } from "@monaco-editor/react";
import type { AgentDiffTab, AgentStatus, CockpitDiffSelection, CockpitTurn, EditRecord, MarkdownMode, OpenTab, ReviewComment, SidebarView, TaskSummary, WorkspaceSummary } from "./types";
import { findTaskForPath, inferLanguage } from "./parsers";
import { EmptyState } from "./components";
import {
  isMarkdownSplitMode,
  resolveTabMarkdownMode,
  shouldRenderMarkdownEditorPane,
  shouldRenderMarkdownPreviewPane,
} from "./markdownTabRender";
import { TaskCockpitPane } from "./TaskCockpitPane";
import { MarkdownPreviewPane } from "./MarkdownPreviewPane";
import { relativeTime } from "./utils";
import type { CockpitRailPanel } from "./store/slices/uiPrefsSlice";
import { registerMonacoInjector } from "./dictationService";

// ---------------------------------------------------------------------------
// AgentDiffViewer
// ---------------------------------------------------------------------------

import { useEditWindow } from "./hooks/useEditWindow";
export { agentDiffKey, agentDiffModelPaths, gitDiffKey, gitDiffModelPaths, DIFF_WINDOW_SIZE } from "./diffModelPaths";
import { agentDiffKey, agentDiffModelPaths, gitDiffKey, gitDiffModelPaths, DIFF_WINDOW_SIZE } from "./diffModelPaths";

export function AgentDiffViewer({
  tab,
  onSelectEdit,
  onShiftWindow,
}: {
  tab: AgentDiffTab;
  onSelectEdit: (idx: number | "total") => void;
  onShiftWindow: (delta: number) => void;
}) {
  const edits: EditRecord[] = tab.agentDiffEdits;
  const selectedEditIndex = tab.agentDiffSelectedIndex;
  const windowStart = tab.agentDiffWindowStart;
  const { visibleEdits, olderCount, newerCount, original, modified } = useEditWindow(
    edits,
    selectedEditIndex,
    windowStart,
  );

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
  originalContent,
  modifiedContent,
  diffNotice,
  isLoadingDiff,
}: {
  selectedDiffPath: string | null;
  originalContent: string | null;
  modifiedContent: string | null;
  diffNotice: string | null;
  isLoadingDiff: boolean;
}) {
  return isLoadingDiff ? (
    <EmptyState title="Loading diff" body="Preparing HEAD vs working-tree comparison…" />
  ) : selectedDiffPath ? (
    <div className="diff-viewer-pane">
      <div className="diff-meta-row">
        <span className="tree-meta">{selectedDiffPath}</span>
        {diffNotice ? <span className="muted-note">{diffNotice}</span> : null}
      </div>
      <div className="editor-pane diff-editor-pane">
        <DiffEditor
          key={gitDiffKey(selectedDiffPath)}
          height="100%"
          original={originalContent ?? ""}
          modified={modifiedContent ?? ""}
          {...gitDiffModelPaths(selectedDiffPath)}
          language={inferLanguage(selectedDiffPath)}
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
  markdownModes,
  isWhatsLeftExpanded,
  setIsWhatsLeftExpanded,
  isCockpitRailExpanded,
  setIsCockpitRailExpanded,
  activeCockpitRailPanel,
  setActiveCockpitRailPanel,
  cockpitRailWidth,
  setCockpitRailWidth,
  selectedDiffPath,
  diffOriginalContent,
  diffModifiedContent,
  diffNotice,
  isLoadingDiff,
  workspace,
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
  onUpdateAgentDiffTab,
  commentsForLiveSession,
  commentsForSelectedTurn,
  overallForTurn,
  setOverallForTurn,
  addCommentForSession,
  updateCommentForSession,
  deleteCommentForSession,
  clearTurnCommentsForSession,
  liveTerminalSessionId,
  handlers,
}: {
  sidebarView: SidebarView;
  openTabs: OpenTab[];
  activeTabId: string | null;
  activeTab: OpenTab | undefined;
  markdownModes: Record<string, MarkdownMode>;
  isWhatsLeftExpanded: boolean;
  setIsWhatsLeftExpanded: React.Dispatch<React.SetStateAction<boolean>>;
  isCockpitRailExpanded: boolean;
  setIsCockpitRailExpanded: React.Dispatch<React.SetStateAction<boolean>>;
  activeCockpitRailPanel: CockpitRailPanel;
  setActiveCockpitRailPanel: React.Dispatch<React.SetStateAction<CockpitRailPanel>>;
  cockpitRailWidth: number;
  setCockpitRailWidth: (value: number) => void;
  selectedDiffPath: string | null;
  diffOriginalContent: string | null;
  diffModifiedContent: string | null;
  diffNotice: string | null;
  isLoadingDiff: boolean;
  workspace: WorkspaceSummary | null;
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
  onRevealFile: (filePath: string) => void;
  onOpenAgentDiffTab: (path: string, edits: EditRecord[]) => void;
  onUpdateAgentDiffTab: (tabId: string, patch: Partial<Pick<AgentDiffTab, "agentDiffSelectedIndex" | "agentDiffWindowStart">>) => void;
  commentsForLiveSession: ReviewComment[];
  commentsForSelectedTurn: (turnId: string | null) => ReviewComment[];
  overallForTurn: (turnId: string | null) => string;
  setOverallForTurn: (turnId: string | null, body: string) => void;
  addCommentForSession: (sessionId: number, params: { turnId: string; filePath: string | null; lineStart: number | null; lineEnd: number | null; body: string }) => void;
  updateCommentForSession: (sessionId: number, id: string, body: string) => void;
  deleteCommentForSession: (sessionId: number, id: string) => void;
  clearTurnCommentsForSession: (sessionId: number, turnId: string) => void;
  liveTerminalSessionId: number | null;
  handlers: EditorHandlers;
}) {
  const dispatch = useAppDispatch();

  // T057 — cockpit content selectors (read from sessionsSlice, not tab fields)
  const cockpitTaskPath = useAppSelector(selectCockpitTaskPath);
  const cockpitChecklist = useAppSelector(selectCockpitChecklist);
  const cockpitTrace = useAppSelector(selectCockpitTrace);
  const cockpitEntry = useMemo(
    () => (cockpitTaskPath && workspace ? findTaskForPath(workspace, cockpitTaskPath) ?? null : null),
    [cockpitTaskPath, workspace],
  );

  // ---- Local editor content state (A4: lives here, not in a sub-hook) ----
  const [localContent, setLocalContent] = useState(activeTab?.content ?? "");
  const autosaveTimerRef = useRef<number | null>(null);

  // Reset local content when active tab changes
  useEffect(() => {
    setLocalContent(activeTab?.content ?? "");
  }, [activeTab?.id]);

  // Debounced autosave
  useEffect(() => {
    if (!activeTab || activeTab.isReadOnly || activeTab.kind === "live-cockpit" || activeTab.kind === "agent-diff") return;
    if (autosaveTimerRef.current !== null) clearTimeout(autosaveTimerRef.current);
    autosaveTimerRef.current = window.setTimeout(() => {
      dispatch(saveTabContent({ tabId: activeTab.id, path: activeTab.path, content: localContent }));
    }, 350);
    return () => {
      if (autosaveTimerRef.current !== null) clearTimeout(autosaveTimerRef.current);
    };
  }, [localContent, activeTab?.id]);

  // ---- Editor change handler (replaces onEditorChange prop) ----
  const handleEditorChange = useCallback((value: string | undefined) => {
    const nextContent = value ?? "";
    setLocalContent(nextContent);
    if (activeTab && !activeTab.isReadOnly) {
      dispatch(tabContentDirtied({ tabId: activeTab.id, content: nextContent }));
    }
  }, [activeTab, dispatch]);

  // ---- Markdown mode (computed locally; was useMarkdownModes) ----
  const markdownMode: MarkdownMode = useMemo(() => {
    if (!activeTab) return "split";
    if (activeTab.isReadOnly || activeTab.kind === "live-cockpit" || activeTab.kind === "agent-diff")
      return "preview";
    return markdownModes[activeTab.id] ?? "preview";
  }, [activeTab, markdownModes]);

  // Per-tab preview scroll ref — always points to the active markdown tab's preview div.
  // Inactive tabs pass scrollRef={undefined} so React clears the ref when they're hidden.
  const markdownPreviewRef = useRef<HTMLDivElement | null>(null);
  // Stable ref to activeTabId — read inside editor scroll listeners without stale closures.
  const activeTabIdRef = useRef<string | null>(activeTabId);
  useEffect(() => { activeTabIdRef.current = activeTabId; }, [activeTabId]);

  // Monaco view-state save/restore across tab switches.
  //
  // Monaco does NOT preserve view state (scroll/cursor/folding) when its container
  // is hidden via display:none and shown again. We save/restore explicitly using the
  // editor's saveViewState/restoreViewState API — this is the same API VS Code uses.
  //
  // Timing matters: we use useLayoutEffect so cleanup (which saves the OUTGOING tab's
  // view state) runs synchronously after DOM mutations but BEFORE the browser paints
  // and BEFORE Monaco's ResizeObserver fires on the newly visible editor. Otherwise
  // Monaco may re-layout the leaving tab and reset its view state to 0 before we save.
  //
  // Restore happens after a double rAF in the new effect body — this gives Monaco
  // two frames to do its own layout/reset on the newly visible editor before we
  // forcibly restore the saved view state.
  type MonacoEditor = Parameters<OnMount>[0];
  type ViewState = ReturnType<MonacoEditor["saveViewState"]>;
  const monacoEditorsRef = useRef<Map<string, MonacoEditor>>(new Map());
  const monacoViewStatesRef = useRef<Map<string, ViewState>>(new Map());

  useLayoutEffect(() => {
    if (!activeTabId) return;
    const tabIdAtRun = activeTabId;
    const editorAtRun = monacoEditorsRef.current.get(tabIdAtRun);

    let raf1: number | null = null;
    if (editorAtRun) {
      const saved = monacoViewStatesRef.current.get(tabIdAtRun);
      raf1 = requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (saved) editorAtRun.restoreViewState(saved);
        });
      });
    }

    // ALWAYS register cleanup so save fires even if the editor mounted late.
    return () => {
      if (raf1 !== null) cancelAnimationFrame(raf1);
      const editorAtCleanup = monacoEditorsRef.current.get(tabIdAtRun);
      if (!editorAtCleanup) return;
      const state = editorAtCleanup.saveViewState();
      if (state) monacoViewStatesRef.current.set(tabIdAtRun, state);
    };
  }, [activeTabId]);

  // Register Monaco text injector for dictation
  useEffect(() => {
    return registerMonacoInjector((text: string) => {
      const editor = monacoEditorsRef.current.get(activeTabId ?? "");
      if (editor) {
        editor.trigger("keyboard", "type", { text });
      }
    });
  }, [activeTabId]);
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
                    tab.kind === "git-diff" ? "diff-editor-tab" : "",
                  ].filter(Boolean).join(" ")}
                  onClick={() => {
                    handlers.onSelectTab(tab.id);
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

          {activeTab?.isMarkdown && activeTab.kind !== "live-cockpit" ? (
            <div className="tab-strip">
              {(activeTab.isReadOnly ? (["preview"] as MarkdownMode[]) : (["source", "preview", "split"] as MarkdownMode[])).map((mode) => (
                <button
                  key={mode}
                  className={markdownMode === mode ? "tab active" : "tab"}
                  onClick={() => {
                    if (activeTabId) dispatch(tabMarkdownModeChanged({ tabId: activeTabId, mode }));
                  }}
                >
                  {mode}
                </button>
              ))}
            </div>
          ) : null}
          {(activeTab?.isMarkdown || activeTab?.kind === "live-cockpit" || activeTab?.kind === "git-diff") ? (
            <div className="tab-strip">
              <button className="tab" onClick={handlers.onRefreshTab} title="Refresh content">↺</button>
            </div>
          ) : null}
        </>
      </div>

      <div className="panel-body editor-surface">
        {openTabs.length === 0 ? (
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
        ) : (
          orderedTabs.map((tab) => {
            const isActive = tab.id === activeTabId;
            // Each markdown tab uses ITS OWN mode — never the active tab's global mode.
            // Otherwise switching between two markdown tabs with different modes
            // unmounts/remounts every Editor when the global mode flag flips,
            // destroying Monaco view state. See markdownTabRender.ts for the rules.
            const tabMarkdownMode = resolveTabMarkdownMode(tab, markdownModes);
            return (
              <div key={tab.id} className={`tab-panel-inner ${isActive ? "is-active" : "is-inactive"}`}>
                {tab.kind === "agent-diff" ? (
                  <AgentDiffViewer
                    tab={tab}
                    onSelectEdit={(idx) => onUpdateAgentDiffTab(tab.id, { agentDiffSelectedIndex: idx })}
                    onShiftWindow={(delta) => {
                      const edits = tab.agentDiffEdits;
                      const current = tab.agentDiffWindowStart;
                      const next = Math.max(0, Math.min(edits.length - DIFF_WINDOW_SIZE, current + delta));
                      onUpdateAgentDiffTab(tab.id, { agentDiffWindowStart: next });
                    }}
                  />
                ) : tab.kind === "git-diff" ? (
                  <DiffViewerPane
                    selectedDiffPath={selectedDiffPath}
                    originalContent={diffOriginalContent}
                    modifiedContent={diffModifiedContent}
                    diffNotice={diffNotice}
                    isLoadingDiff={isLoadingDiff}
                  />
                ) : tab.kind === "live-cockpit" ? (
                  <TaskCockpitPane
                    task={cockpitEntry?.task ?? null}
                    epic={cockpitEntry?.epic ?? null}
                    checklistPath={cockpitChecklist.path}
                    checklistContent={cockpitChecklist.content}
                    tracePath={cockpitTrace.path}
                    traceContent={cockpitTrace.content}
                    isWhatsLeftExpanded={isWhatsLeftExpanded}
                    onToggleWhatsLeft={() => setIsWhatsLeftExpanded((current) => !current)}
                    onOpenMarkdownLink={(path, href) => {
                      handlers.onMarkdownLinkClick({ ...tab, path }, href);
                    }}
                    onOpenTaskArtifact={(fileName) => {
                      const cockpitTask = cockpitEntry?.task ?? null;
                      if (!cockpitTask) return;
                      if (fileName === "reveal") {
                        handlers.onRevealTask(cockpitTask.path);
                        return;
                      }
                      handlers.onOpenTaskArtifact(cockpitTask, fileName);
                    }}
                    workspaceRoot={workspace?.root ?? null}
                    editingNowPath={editingNowPath}
                    turns={turns}
                    autoCommitEnabled={autoCommitEnabled}
                    liveAgentStatus={liveAgentStatus}
                    liveDiffAvailable={liveDiffAvailable}
                    liveDiffEnabled={liveDiffEnabled}
                    onToggleAutoCommit={onToggleAutoCommit}
                    onToggleLiveDiff={onToggleLiveDiff}
                    cockpitDiffSelection={cockpitDiffSelection}
                    onSetCockpitDiffSelection={onSetCockpitDiffSelection}
                    onRevealFile={onRevealFile}
                    onOpenAgentDiffTab={onOpenAgentDiffTab}
                    isCockpitRailExpanded={isCockpitRailExpanded}
                    activeCockpitRailPanel={activeCockpitRailPanel}
                    cockpitRailWidth={cockpitRailWidth}
                    setCockpitRailWidth={setCockpitRailWidth}
                    onToggleRailExpanded={() => setIsCockpitRailExpanded((current) => !current)}
                    onSelectChecklistPanel={() => {
                      setActiveCockpitRailPanel("checklist");
                      setIsCockpitRailExpanded(true);
                    }}
                    onSelectTracePanel={() => {
                      setActiveCockpitRailPanel("trace");
                      setIsCockpitRailExpanded(true);
                    }}
                    onSelectReviewPanel={() => {
                      setActiveCockpitRailPanel("review");
                      setIsCockpitRailExpanded(true);
                    }}
                    commentsForLiveSession={commentsForLiveSession}
                    commentsForSelectedTurn={commentsForSelectedTurn}
                    overallForTurn={overallForTurn}
                    setOverallForTurn={setOverallForTurn}
                    cockpitDiffSelectionTurnId={cockpitDiffSelection?.turnId ?? null}
                    liveTerminalSessionId={liveTerminalSessionId}
                    onAddComment={(params) => {
                      if (liveTerminalSessionId !== null) addCommentForSession(liveTerminalSessionId, params);
                    }}
                    onUpdateComment={(id, body) => {
                      if (liveTerminalSessionId !== null) updateCommentForSession(liveTerminalSessionId, id, body);
                    }}
                    onDeleteComment={(id) => {
                      if (liveTerminalSessionId !== null) deleteCommentForSession(liveTerminalSessionId, id);
                    }}
                    onClearTurnComments={(turnId) => {
                      if (liveTerminalSessionId !== null) clearTurnCommentsForSession(liveTerminalSessionId, turnId);
                    }}
                  />
                ) : tab.isImage ? (
                  <div className="image-preview-surface">
                    {tab.imageUrl ? (
                      <img className="image-preview" src={tab.imageUrl} alt={tab.name} />
                    ) : (
                      <EmptyState title="Image unavailable" body="The image preview could not be prepared." />
                    )}
                  </div>
                ) : tab.isMarkdown ? (
                  <div className={isMarkdownSplitMode(tabMarkdownMode) ? "markdown-layout split" : "markdown-layout"}>
                    {shouldRenderMarkdownEditorPane(tabMarkdownMode) ? (
                      <div className="editor-pane markdown-pane">
                        <Editor
                          height="100%"
                          defaultLanguage={tab.language}
                          language={tab.language}
                          value={localContent}
                          theme="vs-dark"
                          onChange={handleEditorChange}
                          onMount={(editor) => {
                            monacoEditorsRef.current.set(tab.id, editor);
                            editor.onDidScrollChange(() => {
                              if (activeTabIdRef.current !== tab.id) return;
                              const previewEl = markdownPreviewRef.current;
                              if (!previewEl) return;
                              const scrollableHeight = previewEl.scrollHeight - previewEl.clientHeight;
                              if (scrollableHeight <= 0) return;
                              const totalEditorScrollable = editor.getScrollHeight() - editor.getLayoutInfo().height;
                              if (totalEditorScrollable <= 0) return;
                              const ratio = editor.getScrollTop() / totalEditorScrollable;
                              previewEl.scrollTop = ratio * scrollableHeight;
                            });
                          }}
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
                            readOnly: tab.isReadOnly,
                            scrollBeyondLastLine: false,
                          }}
                        />
                      </div>
                    ) : null}

                    {shouldRenderMarkdownPreviewPane(tabMarkdownMode) ? (
                      <MarkdownPreviewPane
                        tab={tab}
                        isWhatsLeftExpanded={isWhatsLeftExpanded}
                        onToggleWhatsLeft={() => setIsWhatsLeftExpanded((current) => !current)}
                        onOpenMarkdownLink={(href) => {
                          handlers.onMarkdownLinkClick(tab, href);
                        }}
                        scrollRef={isActive ? markdownPreviewRef : undefined}
                      />
                    ) : null}
                  </div>
                ) : (
                  <div className="editor-pane">
                    <Editor
                      height="100%"
                      defaultLanguage={tab.language}
                      language={tab.language}
                      value={localContent}
                      theme="vs-dark"
                      onChange={handleEditorChange}
                      onMount={(editor) => { monacoEditorsRef.current.set(tab.id, editor); }}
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
                        readOnly: tab.isReadOnly,
                      }}
                    />
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
