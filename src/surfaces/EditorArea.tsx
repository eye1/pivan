import { useMemo, useCallback } from "react";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import {
  selectOpenTabs,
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
import { openFile, refreshActiveTab, toggleCockpit } from "../store/thunks/tabsThunks";
import { loadDiff } from "../store/thunks/gitThunks";
import { tabMarkdownModeChanged, agentDiffTabUpdated } from "../store/slices/tabsSlice";
import { userRecentsPickerShown, autoOpenCockpitSet } from "../store/slices/uiPrefsSlice";
import { persistAutoCommitPref } from "../store/thunks/autocommitThunks";
import { useDictation } from "../hooks/useDictation";
import type { RootState } from "../store/store";
import { DiffEditor } from "@monaco-editor/react";
import type { AgentDiffTab, EditRecord, MarkdownMode } from "../types";
import { inferLanguage } from "../parsers";
import { EmptyState } from "../sharedComponents";
import { resolveTabMarkdownMode } from "../lib/editor";

import { TaskCockpitPane } from "./TaskCockpitPane";
import { TabEditorPane } from "./TabEditorPane";
import { MemoryIndicator } from "../components/MemoryIndicator";
import { relativeTime } from "../utils";

import { useEditWindow } from "../hooks/useEditWindow";
import {
  agentDiffKey,
  agentDiffModelPaths,
  gitDiffKey,
  gitDiffModelPaths,
  DIFF_EDIT_WINDOW_SIZE,
} from "../lib/cockpit";

function AgentDiffViewer({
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
          <button
            className="agent-diff-overflow"
            onClick={() => onShiftWindow(-DIFF_EDIT_WINDOW_SIZE)}
          >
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
          <button
            className="agent-diff-overflow"
            onClick={() => onShiftWindow(DIFF_EDIT_WINDOW_SIZE)}
          >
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
            scrollBeyondLastLine: false,
            scrollBeyondLastColumn: 0,
            fontSize: 13,
            automaticLayout: true,
          }}
        />
      </div>
    </div>
  );
}

function DiffViewerPane({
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
      {diffNotice ? (
        <div className="diff-meta-row">
          <span className="muted-note">{diffNotice}</span>
        </div>
      ) : null}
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
            scrollBeyondLastLine: false,
            scrollBeyondLastColumn: 0,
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
  const { dictationState, toggleDictation } = useDictation();
  const autoCommitEnabled = useAppSelector((s: RootState) => s.uiPrefs.autoCommitEnabled);
  const autoOpenCockpitPref = useAppSelector((s: RootState) => s.uiPrefs.autoOpenCockpit);

  // Tabs — from Redux
  const openTabs = useAppSelector(selectOpenTabs);
  const allVisibleTabs = useAppSelector(selectVisibleTabs);
  const activeTabId = useAppSelector(selectActiveTabId);
  const activeTab = useAppSelector(selectActiveTab);

  const markdownModes = useAppSelector((s: RootState) => s.tabs.markdownModeByTabId);

  // Git diff
  const selectedDiffPath = useAppSelector(selectSelectedDiffPath);
  const diffOriginalContent = useAppSelector(selectDiffOriginalContent);
  const diffModifiedContent = useAppSelector(selectDiffModifiedContent);
  const diffNotice = useAppSelector(selectDiffNotice);
  const isLoadingDiff = useAppSelector(selectIsLoadingDiff);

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

  // T083 — breadcrumb: filename from tab name, trail is workspace-relative directory path
  const workspaceRoot = useAppSelector((s: RootState) => s.workspace.summary?.root ?? "");
  const breadcrumb = useMemo(() => {
    if (!activeTab || activeTab.kind === "live-cockpit") return null;
    const path = activeTab.path;
    const filename = activeTab.name;
    // Strip workspace root prefix to get relative path
    const relPath =
      workspaceRoot && path.startsWith(workspaceRoot)
        ? path.slice(workspaceRoot.length).replace(/^\//, "")
        : path;
    const parts = relPath.split("/");
    // Trail = everything except the filename
    const trail = parts.length > 1 ? parts.slice(0, -1).join("/") : "";
    return { filename, trail };
  }, [activeTab, workspaceRoot]);

  // T083 — keep all tabs mounted in DOM (preserves editor/preview state)
  const orderedTabs = useMemo(() => {
    const cockpitTabs = allVisibleTabs.filter((tab) => tab.id === "task-cockpit:live");
    const otherTabs = allVisibleTabs.filter((tab) => tab.id !== "task-cockpit:live");
    return [...cockpitTabs, ...otherTabs];
  }, [allVisibleTabs]);

  return (
    <section className="panel editor-panel">
      <div className="panel-header editor-tabs">
        {/* T083 — breadcrumb + actions (no tab strip) */}
        {/* Markdown mode buttons first (left), so right-side controls stay fixed */}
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

        <div className="editor-breadcrumb grow">
          {breadcrumb ? (
            <>
              <span className="breadcrumb-filename">{breadcrumb.filename}</span>
              {breadcrumb.trail ? (
                <span className="breadcrumb-trail">— {breadcrumb.trail}</span>
              ) : null}
            </>
          ) : activeTab?.kind === "live-cockpit" ? (
            <span className="breadcrumb-filename">Cockpit</span>
          ) : activeTab ? (
            <span className="breadcrumb-filename">{activeTab.name}</span>
          ) : (
            <span className="breadcrumb-filename">Welcome</span>
          )}
        </div>

        {activeTab?.isMarkdown && activeTab.kind !== "live-cockpit" ? (
          <div className="tab-strip">
            <button
              className="tab"
              onClick={() => window.dispatchEvent(new CustomEvent("md-preview-search-open"))}
              title="Find in preview (⌘F)"
            >
              🔍
            </button>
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

        {/* Auto-commit toggle — checkmark icon, distinct from gear/cockpit toggle */}
        <button
          className={`editor-action-btn${autoCommitEnabled ? " active" : ""}`}
          onClick={() => dispatch(persistAutoCommitPref(!autoCommitEnabled))}
          title={autoCommitEnabled ? "Auto-commit on" : "Auto-commit off"}
        >
          <svg
            viewBox="0 0 16 16"
            width="14"
            height="14"
            aria-hidden="true"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M3 8l3.5 3.5L13 4" />
          </svg>
        </button>

        {/* Auto-open toggle — eye icon, completely distinct */}
        <button
          className={`editor-action-btn${autoOpenCockpitPref ? " active" : ""}`}
          onClick={() => dispatch(autoOpenCockpitSet(!autoOpenCockpitPref))}
          title={autoOpenCockpitPref ? "Auto-open cockpit on" : "Auto-open cockpit off"}
        >
          <svg
            viewBox="0 0 16 16"
            width="14"
            height="14"
            aria-hidden="true"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M2 8s2-4.5 6-4.5 6 4.5 6 4.5-2 4.5-6 4.5S2 8 2 8z" />
            <circle cx={8} cy={8} r="2" fill={autoOpenCockpitPref ? "currentColor" : "none"} />
          </svg>
        </button>

        {/* Dictation */}
        <button
          className={`editor-action-btn${dictationState.kind === "listening" ? " active" : ""}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={toggleDictation}
          title={
            dictationState.kind === "listening" ? "Stop dictation (F5)" : "Start dictation (F5)"
          }
        >
          🎤
        </button>

        {/* Recents shortcut */}
        <button
          className="editor-action-btn"
          onClick={() => dispatch(userRecentsPickerShown())}
          title="Recent files (⌘E)"
        >
          ⌘E
        </button>

        {/* Cockpit toggle */}
        <button
          className={`editor-action-btn${activeTab?.kind === "live-cockpit" ? " active" : ""}`}
          onClick={() => dispatch(toggleCockpit())}
          title="Toggle cockpit"
        >
          ⚙
        </button>

        <MemoryIndicator />
      </div>

      <div className="panel-body editor-surface">
        {orderedTabs.length === 0 ? (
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
                  <strong>Pi sessions</strong> are the GUI-integrated agent surface for the harness
                  flow.
                </li>
                <li>
                  <strong>Cockpit</strong> is the main live-follow surface for the active Pi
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
                        Math.min(edits.length - DIFF_EDIT_WINDOW_SIZE, current + delta),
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
                ) : (
                  <TabEditorPane key={tab.id} tab={tab} markdownMode={tabMarkdownMode} />
                )}
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
