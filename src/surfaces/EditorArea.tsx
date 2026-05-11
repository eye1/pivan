import { useEffect, useLayoutEffect, useMemo, useRef, useState, useCallback } from "react";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  selectVisibleTabs,
  selectActiveTab,
  selectActiveTabId,
} from "../store/selectors/tabsSelectors";
import {
  selectSelectedDiffPath,
  selectDiffOriginalContent,
  selectDiffModifiedContent,
  selectIsLoadingDiff,
  selectDiffNotice,
} from "../store/selectors/gitSelectors";
import {
  saveTabContent,
  openFile,
  refreshActiveTab,
  toggleCockpit,
} from "../store/thunks/tabsThunks";
import { loadDiff } from "../store/thunks/gitThunks";
import {
  tabMarkdownModeChanged,
  tabContentDirtied,
  tabClosed,
  tabActivated,
  agentDiffTabUpdated,
} from "../store/slices/tabsSlice";
import { workspaceErrorSet } from "../store/slices/uiPrefsSlice";
import type { RootState } from "../store/store";
import Editor, { DiffEditor, type OnMount } from "@monaco-editor/react";
import type { AgentDiffTab, EditRecord, MarkdownMode, OpenTab } from "../types";
import { inferLanguage, isExternalUrl, resolveMarkdownPath } from "../parsers";
import { formatError } from "../lib/formatError";
import { EmptyState } from "../sharedComponents";
import {
  isMarkdownSplitMode,
  resolveTabMarkdownMode,
  shouldRenderMarkdownEditorPane,
  shouldRenderMarkdownPreviewPane,
} from "../lib/markdownTabRender";
import { TaskCockpitPane } from "./TaskCockpitPane";
import { MarkdownPreviewPane } from "../components/MarkdownPreviewPane";
import { relativeTime } from "../utils";
import { registerMonacoInjector } from "../lib/dictationService";

import { useEditWindow } from "../hooks/useEditWindow";
export {
  agentDiffKey,
  agentDiffModelPaths,
  gitDiffKey,
  gitDiffModelPaths,
  DIFF_WINDOW_SIZE,
} from "../lib/diffModelPaths";
import {
  agentDiffKey,
  agentDiffModelPaths,
  gitDiffKey,
  gitDiffModelPaths,
  DIFF_WINDOW_SIZE,
} from "../lib/diffModelPaths";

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
    <EmptyState
      title="Pick a changed file"
      body="Select a file from the left to inspect its diff against HEAD."
    />
  );
}

export function EditorArea() {
  const dispatch = useAppDispatch();

  // Tabs — from Redux
  const openTabs = useAppSelector(selectVisibleTabs);
  const activeTabId = useAppSelector(selectActiveTabId);
  const activeTab = useAppSelector(selectActiveTab);

  const [isWhatsLeftExpanded, setIsWhatsLeftExpanded] = useState(false);

  // Reset What's Left expanded state on tab switch
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setIsWhatsLeftExpanded(false);
  }, [activeTabId]);

  const markdownModes = useAppSelector((s: RootState) => s.tabs.markdownModeByTabId);

  // Git diff
  const selectedDiffPath = useAppSelector(selectSelectedDiffPath);
  const diffOriginalContent = useAppSelector(selectDiffOriginalContent);
  const diffModifiedContent = useAppSelector(selectDiffModifiedContent);
  const diffNotice = useAppSelector(selectDiffNotice);
  const isLoadingDiff = useAppSelector(selectIsLoadingDiff);

  // ---

  const [localContent, setLocalContent] = useState(activeTab?.content ?? "");
  const autosaveTimerRef = useRef<number | null>(null);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- syncing local state to prop
    setLocalContent(activeTab?.content ?? "");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: only reset on tab switch, not on content change
  }, [activeTab?.id]);

  useEffect(() => {
    if (
      !activeTab ||
      activeTab.isReadOnly ||
      activeTab.kind === "live-cockpit" ||
      activeTab.kind === "agent-diff"
    )
      return;
    if (autosaveTimerRef.current !== null) clearTimeout(autosaveTimerRef.current);
    autosaveTimerRef.current = window.setTimeout(() => {
      dispatch(
        saveTabContent({ tabId: activeTab.id, path: activeTab.path, content: localContent }),
      );
    }, 350);
    return () => {
      if (autosaveTimerRef.current !== null) clearTimeout(autosaveTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localContent, activeTab?.id]);

  const handleEditorChange = useCallback(
    (value: string | undefined) => {
      const nextContent = value ?? "";
      setLocalContent(nextContent);
      if (activeTab && !activeTab.isReadOnly) {
        dispatch(tabContentDirtied({ tabId: activeTab.id, content: nextContent }));
      }
    },
    [activeTab, dispatch],
  );

  const handleMarkdownLinkClick = useCallback(
    async (tab: OpenTab, href: string | undefined) => {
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
      const resolvedPath = resolveMarkdownPath(tab.path, href);
      if (!resolvedPath || resolvedPath.startsWith("#")) return;
      try {
        await dispatch(
          openFile({
            path: resolvedPath,
            source: tab.kind === "project-file" ? "project" : "task-artifact",
          }),
        ).unwrap();
        dispatch(workspaceErrorSet(null));
      } catch (error) {
        dispatch(workspaceErrorSet(formatError(error, `open link ${href}`)));
      }
    },
    [dispatch],
  );

  const handleRefreshTab = useCallback(() => {
    if (!activeTab) return;
    if (activeTab.kind === "git-diff") {
      dispatch(loadDiff({ path: activeTab.path, openTabs }));
      return;
    }
    dispatch(refreshActiveTab());
  }, [dispatch, activeTab, openTabs]);

  const markdownMode: MarkdownMode = useMemo(() => {
    if (!activeTab) return "split";
    if (
      activeTab.isReadOnly ||
      activeTab.kind === "live-cockpit" ||
      activeTab.kind === "agent-diff"
    )
      return "preview";
    return markdownModes[activeTab.id] ?? "preview";
  }, [activeTab, markdownModes]);

  // Per-tab preview scroll ref for sync-scrolling with Monaco editor.
  const markdownPreviewRef = useRef<HTMLDivElement | null>(null);
  const activeTabIdRef = useRef<string | null>(activeTabId);
  useEffect(() => {
    activeTabIdRef.current = activeTabId;
  }, [activeTabId]);

  // Monaco save/restore view state across tab switches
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

    return () => {
      if (raf1 !== null) cancelAnimationFrame(raf1);
      // eslint-disable-next-line react-hooks/exhaustive-deps -- ref in cleanup
      const editorAtCleanup = monacoEditorsRef.current.get(tabIdAtRun);
      if (!editorAtCleanup) return;
      const state = editorAtCleanup.saveViewState();
      // eslint-disable-next-line react-hooks/exhaustive-deps -- ref in cleanup
      if (state) monacoViewStatesRef.current.set(tabIdAtRun, state);
    };
  }, [activeTabId]);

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
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  onClick={() => dispatch(tabActivated(tab.id))}
                >
                  <span>{tab.name}</span>
                  <span
                    className="close-x"
                    onClick={(event) => {
                      event.stopPropagation();
                      if (tab.id === "task-cockpit:live") {
                        // Cockpit tab is synthetic (selector-derived).
                        // Close via toggleCockpit, not tabClosed.
                        dispatch(toggleCockpit());
                        return;
                      }
                      dispatch(tabClosed(tab.id));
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
              {(activeTab.isReadOnly
                ? (["preview"] as MarkdownMode[])
                : (["source", "preview", "split"] as MarkdownMode[])
              ).map((mode) => (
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
          {activeTab?.isMarkdown ||
          activeTab?.kind === "live-cockpit" ||
          activeTab?.kind === "git-diff" ? (
            <div className="tab-strip">
              <button className="tab" onClick={handleRefreshTab} title="Refresh content">
                ↺
              </button>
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
                An <strong>AI-operated execution workspace</strong> for planning, running, and
                tracking structured work in files.
              </p>
              <p>
                <strong>KISS — no fancy tools, just paper.</strong> The operator sets direction. The
                harness holds state. The model executes. Plan in <code>plan.md</code>, log in{" "}
                <code>trace.md</code>, track in <code>checklist.md</code>. State lives in files. Git
                ties it together.
              </p>
              <ul className="welcome-bullet-list">
                <li>
                  Think <strong>expedition map</strong>, <strong>field notebook</strong>,{" "}
                  <strong>aviation checklist</strong>, <strong>post-flight review</strong>.
                </li>
                <li>
                  <strong>Tasks</strong> expose the working state instead of hiding it behind tool
                  magic.
                </li>
                <li>
                  <strong>Files</strong> keep the workspace direct and editable.
                </li>
                <li>
                  <strong>Terminal</strong> is the operating surface for <code>/rh-task</code>,{" "}
                  <code>/rh-checkpoint</code>, and the harness flow.
                </li>
                <li>
                  <strong>Cockpit</strong> is the main live-follow surface for the active terminal
                  session, showing the task state when one is known.
                </li>
              </ul>
              <div className="artifact-actions compact-actions welcome-actions">
                <button
                  className="text-link-button"
                  onClick={() => void dispatch(openFile({ path: "README.md", source: "project" }))}
                >
                  Open README.md
                </button>
                <button
                  className="text-link-button"
                  onClick={() => void dispatch(openFile({ path: "SETUP.md", source: "project" }))}
                >
                  Open SETUP.md
                </button>
              </div>
            </div>
          </div>
        ) : (
          orderedTabs.map((tab) => {
            const isActive = tab.id === activeTabId;
            const tabMarkdownMode = resolveTabMarkdownMode(tab, markdownModes);
            return (
              <div
                key={tab.id}
                className={`tab-panel-inner ${isActive ? "is-active" : "is-inactive"}`}
              >
                {tab.kind === "agent-diff" ? (
                  <AgentDiffViewer
                    tab={tab}
                    onSelectEdit={(idx) =>
                      dispatch(
                        agentDiffTabUpdated({
                          tabId: tab.id,
                          patch: { agentDiffSelectedIndex: idx },
                        }),
                      )
                    }
                    onShiftWindow={(delta) => {
                      const edits = tab.agentDiffEdits;
                      const current = tab.agentDiffWindowStart;
                      const next = Math.max(
                        0,
                        Math.min(edits.length - DIFF_WINDOW_SIZE, current + delta),
                      );
                      dispatch(
                        agentDiffTabUpdated({
                          tabId: tab.id,
                          patch: { agentDiffWindowStart: next },
                        }),
                      );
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
                  <TaskCockpitPane />
                ) : tab.isImage ? (
                  <div className="image-preview-surface">
                    {tab.imageUrl ? (
                      <img className="image-preview" src={tab.imageUrl} alt={tab.name} />
                    ) : (
                      <EmptyState
                        title="Image unavailable"
                        body="The image preview could not be prepared."
                      />
                    )}
                  </div>
                ) : tab.isMarkdown ? (
                  <div
                    className={
                      isMarkdownSplitMode(tabMarkdownMode)
                        ? "markdown-layout split"
                        : "markdown-layout"
                    }
                  >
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
                            // eslint-disable-next-line react-hooks/refs -- Monaco onMount fires post-mount, not during render
                            monacoEditorsRef.current.set(tab.id, editor);
                            editor.onDidScrollChange(() => {
                              if (activeTabIdRef.current !== tab.id) return;
                              const previewEl = markdownPreviewRef.current;
                              if (!previewEl) return;
                              const scrollableHeight =
                                previewEl.scrollHeight - previewEl.clientHeight;
                              if (scrollableHeight <= 0) return;
                              const totalEditorScrollable =
                                editor.getScrollHeight() - editor.getLayoutInfo().height;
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
                          handleMarkdownLinkClick(tab, href);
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
                      onMount={(editor) => {
                        monacoEditorsRef.current.set(tab.id, editor);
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
