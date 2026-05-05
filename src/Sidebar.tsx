import { useEffect, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import { type TreeApi } from "react-arborist";
import type { EpicSummary, FileSearchResult, GitChangedFile, ProjectTreeNode, SidebarView, TaskSummary } from "./types";
import { formatRhTaskCommand } from "./utils";
import {
  computeEpicProgressPercent,
  filterVisibleTasks,
  groupTasksByStatus,
  isActiveTask,
  isDoneTask,
  isOngoingEpic,
  joinPath,
} from "./parsers";
import { EmptyState, TaskProgressBar, TaskStatusBadge } from "./components";
import { FileSearchResults, ProjectTreePanel } from "./ProjectTreePanel";

// ---------------------------------------------------------------------------
// DiffFileListItem
// ---------------------------------------------------------------------------

export function DiffFileListItem({
  file,
  selectedDiffPath,
  onOpenDiff,
}: {
  file: GitChangedFile;
  selectedDiffPath: string | null;
  onOpenDiff: (file: GitChangedFile) => void;
}) {
  return (
    <li>
      <button
        type="button"
        className={selectedDiffPath === file.path ? "tree-button active task-button diff-file-row" : "tree-button task-button diff-file-row"}
        onClick={() => onOpenDiff(file)}
      >
        <span className="task-button-main">
          <span className="tree-node-label">{file.repoRelativePath}</span>
          <span className="tree-meta">{file.status}</span>
        </span>
      </button>
    </li>
  );
}

// ---------------------------------------------------------------------------
// TaskContextMenu
// ---------------------------------------------------------------------------

function TaskContextMenu({
  x,
  y,
  command,
  onCopy,
  onClose,
}: {
  x: number;
  y: number;
  command: string;
  onCopy: () => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onMouseDown(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    }
    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, [onClose]);

  return (
    <div
      ref={ref}
      className="task-context-menu"
      style={{ position: "fixed", top: y, left: x }}
    >
      <button
        className="task-context-menu-item"
        onClick={() => { onCopy(); onClose(); }}
      >
        Copy <span className="task-context-menu-cmd">{command}</span>
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// TaskBucket + EpicTaskGroup
// ---------------------------------------------------------------------------

export function TaskBucket({
  title,
  tasks,
  epicId,
  selectedTaskPath,
  onOpenTask,
  onOpenTaskArtifact,
  onRevealTask,
  onCopyTaskCommand,
}: {
  title: string;
  tasks: TaskSummary[];
  epicId: string;
  selectedTaskPath: string | null;
  onOpenTask: (task: TaskSummary) => void;
  onOpenTaskArtifact: (task: TaskSummary, fileName: string) => void;
  onRevealTask: (taskPath: string) => void;
  onCopyTaskCommand: (command: string) => void;
}) {
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; command: string } | null>(null);

  if (tasks.length === 0) {
    return null;
  }

  return (
    <li>
      <div className="task-bucket-label">{title}</div>
      <ul className="tree-list nested">
        {tasks.map((task) => {
          const isSelected = selectedTaskPath === task.path;

          return (
            <li key={task.path}>
              <button
                className={isSelected ? "tree-button active task-button" : "tree-button task-button"}
                onClick={() => onOpenTask(task)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setContextMenu({ x: e.clientX, y: e.clientY, command: formatRhTaskCommand(epicId, task.id) });
                }}
              >
                <span className="task-button-main">
                  <span className="task-title-row">
                    {task.id} — {task.slug}
                    {task.lock ? (
                      <span
                        className="task-lock-indicator"
                        title={`Locked by ${task.lock.owner} since ${new Date(task.lock.started).toLocaleString()}`}
                        aria-label={`Locked by ${task.lock.owner}`}
                      >
                        🔒
                      </span>
                    ) : null}
                  </span>
                  <TaskStatusBadge task={task} />
                </span>
                <span className="task-button-meta">
                  <span className="tree-meta">{task.latestVersion ?? "no version"}</span>
                  <TaskProgressBar task={task} />
                  <span className="tree-meta task-progress-label">{task.progressPercent ?? 0}%</span>
                </span>
                {isSelected ? (
                  <span className="task-inline-actions">
                    <span
                      className="task-inline-link"
                      onClick={(event) => {
                        event.stopPropagation();
                        onOpenTaskArtifact(task, "checklist.md");
                      }}
                    >
                      📋 Checklist
                    </span>
                    <span
                      className="task-inline-link"
                      onClick={(event) => {
                        event.stopPropagation();
                        onOpenTaskArtifact(task, "plan.md");
                      }}
                    >
                      🗺 Plan
                    </span>
                    <span
                      className="task-inline-link"
                      onClick={(event) => {
                        event.stopPropagation();
                        onOpenTaskArtifact(task, "trace.md");
                      }}
                    >
                      🧭 Trace
                    </span>
                    <span
                      className="task-inline-link"
                      onClick={(event) => {
                        event.stopPropagation();
                        onRevealTask(task.path);
                      }}
                    >
                      📁 Reveal
                    </span>
                  </span>
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>
      {contextMenu ? (
        <TaskContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          command={contextMenu.command}
          onCopy={() => onCopyTaskCommand(contextMenu.command)}
          onClose={() => setContextMenu(null)}
        />
      ) : null}
    </li>
  );
}

function formatOngoingEpicCounts(tasks: TaskSummary[]) {
  let done = 0;
  let active = 0;
  let proposed = 0;

  tasks.forEach((task) => {
    const status = task.statusText ?? "";
    if (status.startsWith("❌")) {
      return;
    }
    if (isDoneTask(task)) {
      done += 1;
      return;
    }
    if (isActiveTask(task)) {
      active += 1;
      return;
    }
    proposed += 1;
  });

  const parts = [`${done} done`, `${active} active`];
  if (proposed > 0) {
    parts.push(`${proposed} proposed`);
  }
  return parts.join(" · ");
}

export function EpicTaskGroup({
  title,
  epics,
  selectedEpicId,
  selectedTaskPath,
  hideCompletedTasks,
  headerActions,
  onToggleEpic,
  onOpenTask,
  onOpenTaskArtifact,
  onRevealTask,
  onRevealEpic,
  onOpenFile,
  onCopyTaskCommand,
}: {
  title: string;
  epics: EpicSummary[];
  selectedEpicId: string | null;
  selectedTaskPath: string | null;
  hideCompletedTasks: boolean;
  headerActions?: React.ReactNode;
  onToggleEpic: (epicId: string) => void;
  onOpenTask: (task: TaskSummary) => void;
  onOpenTaskArtifact: (task: TaskSummary, fileName: string) => void;
  onRevealTask: (taskPath: string) => void;
  onRevealEpic: (epicPath: string) => void;
  onOpenFile: (path: string, source: "project" | "task-artifact" | "task-cockpit") => Promise<void>;
  onCopyTaskCommand: (command: string) => void;
}) {
  if (epics.length === 0) {
    return null;
  }

  return (
    <section>
      <div className="section-title-row">
        <div className="section-title no-margin">{title}</div>
        {headerActions ? <div className="task-filter-row">{headerActions}</div> : null}
      </div>
      <ul className="tree-list">
        {epics.map((epic) => {
          const visibleTasks = filterVisibleTasks(epic.tasks, hideCompletedTasks);
          const groupedTasks = groupTasksByStatus(visibleTasks);
          const epicProgressPercent = computeEpicProgressPercent(epic.tasks);
          const ongoingEpic = isOngoingEpic(epic);
          const ongoingCountsLabel = formatOngoingEpicCounts(epic.tasks);

          return (
            <li key={epic.path}>
              <button
                className={selectedEpicId === epic.id ? "tree-button task-button epic-button active" : "tree-button task-button epic-button"}
                onClick={() => onToggleEpic(epic.id)}
              >
                <span className="epic-button-main">
                  <span className="epic-chevron" aria-hidden="true">{selectedEpicId === epic.id ? "▾" : "▸"}</span>
                  <span className="epic-id">{epic.id}</span>
                  <span className="tree-meta epic-slug">{epic.slug}</span>
                </span>
                <span className="task-button-meta epic-button-meta">
                  <span className="tree-meta">{visibleTasks.length} tasks</span>
                  {ongoingEpic ? (
                    <span className="tree-meta epic-count-summary">{ongoingCountsLabel}</span>
                  ) : (
                    <>
                      <TaskProgressBar percent={epicProgressPercent} progressText={`${epicProgressPercent}%`} />
                      <span className="tree-meta epic-progress-label">{epicProgressPercent}%</span>
                    </>
                  )}
                </span>
              </button>
              {selectedEpicId === epic.id ? (
                <ul className="tree-list nested">
                  <li>
                    <div className="epic-inline-actions">
                      <span className="task-inline-link" onClick={() => { void onOpenFile(joinPath(epic.path, "epic.md"), "task-artifact"); }}>
                        📘 epic.md
                      </span>
                      <span className="task-inline-link" onClick={() => { void onOpenFile(joinPath(epic.path, "INDEX.md"), "task-artifact"); }}>
                        🗂 INDEX.md
                      </span>
                      <span className="task-inline-link" onClick={() => { onRevealEpic(epic.path); }}>
                        📁 Reveal
                      </span>
                    </div>
                  </li>
                  <TaskBucket
                    title="Todo"
                    tasks={groupedTasks.todo}
                    epicId={epic.id}
                    selectedTaskPath={selectedTaskPath}
                    onOpenTask={onOpenTask}
                    onOpenTaskArtifact={onOpenTaskArtifact}
                    onRevealTask={onRevealTask}
                    onCopyTaskCommand={onCopyTaskCommand}
                  />
                  <TaskBucket
                    title="Active"
                    tasks={groupedTasks.active}
                    epicId={epic.id}
                    selectedTaskPath={selectedTaskPath}
                    onOpenTask={onOpenTask}
                    onOpenTaskArtifact={onOpenTaskArtifact}
                    onRevealTask={onRevealTask}
                    onCopyTaskCommand={onCopyTaskCommand}
                  />
                  {!hideCompletedTasks ? (
                    <TaskBucket
                      title="Done"
                      tasks={groupedTasks.done}
                      epicId={epic.id}
                      selectedTaskPath={selectedTaskPath}
                      onOpenTask={onOpenTask}
                      onOpenTaskArtifact={onOpenTaskArtifact}
                      onRevealTask={onRevealTask}
                      onCopyTaskCommand={onCopyTaskCommand}
                    />
                  ) : null}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Sidebar — left panel (tasks / files / diff views + nav tabs)
// ---------------------------------------------------------------------------

export type SidebarHandlers = {
  onToggleEpic: (epicId: string) => void;
  onOpenTask: (task: TaskSummary) => void;
  onOpenTaskArtifact: (task: TaskSummary, fileName: string) => void;
  onRevealTask: (taskPath: string) => void;
  onRevealEpic: (epicPath: string) => void;
  onOpenFile: (path: string, source: "project" | "task-artifact" | "task-cockpit") => Promise<void>;
  onToggleDirectory: (path: string) => Promise<void>;
  onCreateDirectory: (parentPath: string) => void;
  onCreateMarkdownFile: (parentPath: string) => void;
  onCreateTextFile: (parentPath: string) => void;
  onDeleteEntry: (parentPath: string, targetPath: string, kind: "file" | "directory") => void;
  onRefreshWorkspaceSummary: () => void;
  onRefreshProjectTree: () => void;
  onRefreshGitStatus: () => Promise<void>;
  onCommitAndPushAll: () => Promise<string>;
  onOpenGitDiff: (path: string, label: string) => void;
  onToggleCockpit: () => void;
};

export function Sidebar({
  sidebarView,
  setSidebarView,
  isLiveCockpitOpen,
  workspaceRoot,
  groupedEpics,
  selectedEpicId,
  highlightedTaskPath,
  hideDone,
  setHideDone,
  gitStatus,
  isLoadingGitStatus,
  groupedGitFiles,
  selectedDiffPath,
  setSelectedDiffPath: _setSelectedDiffPath,
  isFileSearchVisible,
  setIsFileSearchVisible,
  fileSearchQuery,
  setFileSearchQuery,
  fileSearchResults,
  isSearchingFiles,
  projectTreeRef,
  projectTreeData,
  expandedPaths,
  loadingDirectories,
  projectSelection,
  fileSearchInputRef,
  handlers,
}: {
  sidebarView: SidebarView;
  setSidebarView: React.Dispatch<React.SetStateAction<SidebarView>>;
  isLiveCockpitOpen: boolean;
  workspaceRoot: string | null;
  groupedEpics: { ongoing: EpicSummary[]; activeInitiatives: EpicSummary[]; completedInitiatives: EpicSummary[] };
  selectedEpicId: string | null;
  highlightedTaskPath: string | null;
  hideDone: boolean;
  setHideDone: React.Dispatch<React.SetStateAction<boolean>>;
  gitStatus: import("./types").GitRepoStatus | null;
  isLoadingGitStatus: boolean;
  groupedGitFiles: { changed: GitChangedFile[]; added: GitChangedFile[] };
  selectedDiffPath: string | null;
  setSelectedDiffPath: React.Dispatch<React.SetStateAction<string | null>>;
  isFileSearchVisible: boolean;
  setIsFileSearchVisible: React.Dispatch<React.SetStateAction<boolean>>;
  fileSearchQuery: string;
  setFileSearchQuery: React.Dispatch<React.SetStateAction<string>>;
  fileSearchResults: FileSearchResult[];
  isSearchingFiles: boolean;
  projectTreeRef: RefObject<TreeApi<ProjectTreeNode> | null>;
  projectTreeData: ProjectTreeNode[];
  expandedPaths: string[];
  loadingDirectories: string[];
  projectSelection: string | null;
  fileSearchInputRef: RefObject<HTMLInputElement | null>;
  handlers: SidebarHandlers;
}) {
  const hasWorkspace = workspaceRoot !== null;
  const [isCommittingAll, setIsCommittingAll] = useState(false);
  const [commitNotice, setCommitNotice] = useState<{ tone: "success" | "error" | "info"; message: string } | null>(null);
  const commitNoticeTimeoutRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (commitNoticeTimeoutRef.current !== null) {
        window.clearTimeout(commitNoticeTimeoutRef.current);
      }
    };
  }, []);

  function showCommitNotice(tone: "success" | "error" | "info", message: string, autoClearMs = 4000) {
    if (commitNoticeTimeoutRef.current !== null) {
      window.clearTimeout(commitNoticeTimeoutRef.current);
      commitNoticeTimeoutRef.current = null;
    }
    setCommitNotice({ tone, message });
    if (autoClearMs <= 0) {
      return;
    }
    commitNoticeTimeoutRef.current = window.setTimeout(() => {
      setCommitNotice(null);
      commitNoticeTimeoutRef.current = null;
    }, autoClearMs);
  }

  async function handleCommitAndPushAll() {
    if (isCommittingAll) {
      return;
    }
    flushSync(() => {
      setIsCommittingAll(true);
      showCommitNotice("info", "Running git add, commit, and push…", 0);
    });
    await new Promise((resolve) => window.setTimeout(resolve, 60));
    try {
      const message = await handlers.onCommitAndPushAll();
      showCommitNotice("success", message);
    } catch (error) {
      showCommitNotice("error", error instanceof Error ? error.message : String(error));
    } finally {
      setIsCommittingAll(false);
    }
  }

  function handleCopyTaskCommand(command: string) {
    navigator.clipboard.writeText(command).catch(() => {});
  }

  return (
    <aside className="left-sidebar panel">
      <div className="panel-header">
        <div className="tab-strip">
          <button
            className={sidebarView === "tasks" ? "tab active" : "tab"}
            onClick={() => setSidebarView("tasks")}
          >
            Tasks
          </button>
          <button
            className={sidebarView === "project" ? "tab active" : "tab"}
            onClick={() => setSidebarView("project")}
          >
            Files
          </button>
          <button
            className={sidebarView === "diff" ? "tab active" : "tab"}
            onClick={() => setSidebarView("diff")}
          >
            Diff
          </button>
        </div>
        <button
          className={isLiveCockpitOpen ? "cockpit-launch-btn open" : "cockpit-launch-btn"}
          onClick={handlers.onToggleCockpit}
          title="Open live cockpit"
          aria-label="Open live cockpit"
        >
          <svg viewBox="0 0 14 14" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
            <circle cx="7" cy="7" r="5.5" />
            <path d="M7 7 l2.0-2.4" />
            <circle cx="7" cy="7" r="1.1" fill="currentColor" stroke="none" />
          </svg>
          Cockpit
        </button>
      </div>

      <div className="panel-body sidebar-body">
        <div className="sidebar-scroll-section">
          {sidebarView === "project" ? (
            hasWorkspace ? (
              <section className="project-tree-section">
                <div className="section-title-row">
                  <div className="section-title no-margin">Files</div>
                  <div className="task-filter-row">
                    {isFileSearchVisible ? (
                      <>
                        <input
                          ref={fileSearchInputRef}
                          className="sidebar-search-input"
                          value={fileSearchQuery}
                          onChange={(event) => setFileSearchQuery(event.target.value)}
                          placeholder="Search filenames"
                          aria-label="Search filenames"
                        />
                        <button
                          className="secondary-button compact-button icon-button"
                          onClick={() => {
                            setIsFileSearchVisible(false);
                            setFileSearchQuery("");
                          }}
                          title="Close search"
                          aria-label="Close search"
                        >
                          ×
                        </button>
                      </>
                    ) : (
                      <button
                        className="secondary-button compact-button icon-button"
                        onClick={() => setIsFileSearchVisible(true)}
                        title="Search files"
                        aria-label="Search files"
                      >
                        <svg viewBox="0 0 16 16" aria-hidden="true">
                          <circle cx="7" cy="7" r="4.2" fill="none" stroke="currentColor" strokeWidth="1.4" />
                          <path d="M10.4 10.4 13.2 13.2" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                        </svg>
                      </button>
                    )}
                    <button
                      className="secondary-button compact-button icon-button"
                      onClick={handlers.onRefreshProjectTree}
                      title="Refresh files"
                      aria-label="Refresh files"
                    >
                      <svg viewBox="0 0 16 16" aria-hidden="true">
                        <path d="M13 3.5v3h-3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                        <path d="M12.4 6A5 5 0 1 0 13 9.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </button>
                  </div>
                </div>
                {isFileSearchVisible && fileSearchQuery.trim() ? (
                  <FileSearchResults
                    query={fileSearchQuery}
                    results={fileSearchResults}
                    isSearching={isSearchingFiles}
                    onOpenFile={(path) => void handlers.onOpenFile(path, "project")}
                  />
                ) : (
                  <ProjectTreePanel
                    treeRef={projectTreeRef}
                    data={projectTreeData}
                    rootPath={workspaceRoot!}
                    expandedPaths={expandedPaths}
                    loadingDirectories={loadingDirectories}
                    onToggleDirectory={handlers.onToggleDirectory}
                    onOpenFile={(path) => handlers.onOpenFile(path, "project")}
                    onCreateDirectory={handlers.onCreateDirectory}
                    onCreateMarkdownFile={handlers.onCreateMarkdownFile}
                    onCreateTextFile={handlers.onCreateTextFile}
                    onDeleteEntry={handlers.onDeleteEntry}
                    selection={projectSelection}
                  />
                )}
              </section>
            ) : (
              <EmptyState
                title="Workspace unavailable"
                body="The app resolves the km-repo-tasks workspace root automatically from its runtime location. If discovery fails, verify it is running from inside the km-repo-tasks checkout."
              />
            )
          ) : sidebarView === "tasks" && hasWorkspace ? (
            <section className="task-surface">
              <div className="section-title-row">
                <div className="section-title no-margin">Tasks</div>
                <div className="task-filter-row">
                  <button
                    className="secondary-button compact-button icon-button"
                    onClick={handlers.onRefreshWorkspaceSummary}
                    title="Refresh tasks"
                    aria-label="Refresh tasks"
                  >
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M13 3.5v3h-3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                      <path d="M12.4 6A5 5 0 1 0 13 9.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </button>
                  <button
                    className={hideDone ? "secondary-button compact-button icon-button active-toggle" : "secondary-button compact-button icon-button"}
                    onClick={() => setHideDone((current) => !current)}
                    title={hideDone ? "Show done" : "Hide done"}
                    aria-label={hideDone ? "Show done" : "Hide done"}
                  >
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M2.5 3.5h11l-4.3 5v3.1l-2.4 1.4V8.5z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
                      {hideDone ? <path d="M3 13 13 3" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /> : null}
                    </svg>
                  </button>
                </div>
              </div>
              <EpicTaskGroup
                title="Ongoing"
                epics={groupedEpics.ongoing}
                selectedEpicId={selectedEpicId}
                selectedTaskPath={highlightedTaskPath}
                hideCompletedTasks={hideDone}
                onToggleEpic={handlers.onToggleEpic}
                onOpenTask={handlers.onOpenTask}
                onOpenTaskArtifact={handlers.onOpenTaskArtifact}
                onRevealTask={handlers.onRevealTask}
                onRevealEpic={handlers.onRevealEpic}
                onOpenFile={handlers.onOpenFile}
                onCopyTaskCommand={handleCopyTaskCommand}
              />
              <EpicTaskGroup
                title="Initiatives"
                epics={groupedEpics.activeInitiatives}
                selectedEpicId={selectedEpicId}
                selectedTaskPath={highlightedTaskPath}
                hideCompletedTasks={hideDone}
                onToggleEpic={handlers.onToggleEpic}
                onOpenTask={handlers.onOpenTask}
                onOpenTaskArtifact={handlers.onOpenTaskArtifact}
                onRevealTask={handlers.onRevealTask}
                onRevealEpic={handlers.onRevealEpic}
                onOpenFile={handlers.onOpenFile}
                onCopyTaskCommand={handleCopyTaskCommand}
              />
              <EpicTaskGroup
                title="Completed initiatives"
                epics={groupedEpics.completedInitiatives}
                selectedEpicId={selectedEpicId}
                selectedTaskPath={highlightedTaskPath}
                hideCompletedTasks={hideDone}
                onToggleEpic={handlers.onToggleEpic}
                onOpenTask={handlers.onOpenTask}
                onOpenTaskArtifact={handlers.onOpenTaskArtifact}
                onRevealTask={handlers.onRevealTask}
                onRevealEpic={handlers.onRevealEpic}
                onOpenFile={handlers.onOpenFile}
                onCopyTaskCommand={handleCopyTaskCommand}
              />
            </section>
          ) : sidebarView === "diff" ? (
            <section className="task-surface">
              <div className="section-title-row">
                <div className="section-title no-margin">Diff</div>
                <div className="task-filter-row diff-header-actions">
                  <button
                    className="secondary-button compact-button icon-button"
                    onClick={() => void handlers.onRefreshGitStatus()}
                    title="Refresh diff"
                    aria-label="Refresh diff"
                    disabled={isLoadingGitStatus}
                  >
                    {isLoadingGitStatus ? "…" : (
                      <svg viewBox="0 0 16 16" aria-hidden="true">
                        <path d="M13 3.5v3h-3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                        <path d="M12.4 6A5 5 0 1 0 13 9.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    )}
                  </button>
                  <button
                    className={isCommittingAll ? "secondary-button compact-button diff-commit-button in-progress" : "secondary-button compact-button diff-commit-button"}
                    onClick={() => {
                      void handleCommitAndPushAll();
                    }}
                    disabled={isCommittingAll || !gitStatus || gitStatus.files.length === 0}
                    title="Commit and push all changed files"
                  >
                    {isCommittingAll ? (
                      <span className="diff-commit-button-label"><span className="button-spinner" aria-hidden="true" /> Committing…</span>
                    ) : "Commit & Push All"}
                  </button>
                </div>
              </div>
              {commitNotice ? <div className={`diff-status-note ${commitNotice.tone}`}>{commitNotice.message}</div> : null}
              {isLoadingGitStatus ? (
                <EmptyState title="Loading git status" body="Inspecting changed files…" />
              ) : !gitStatus ? (
                <EmptyState title="No git repo in context" body="The current workspace context is not inside a git repository the diff viewer can inspect." />
              ) : gitStatus.files.length === 0 ? (
                <EmptyState title="Working tree clean" body="No modified, staged, or untracked files were found for the current repo context." />
              ) : (
                <div className="diff-file-groups">
                  <section>
                    <div className="section-title">Changed</div>
                    {groupedGitFiles.changed.length === 0 ? (
                      <div className="muted-note">No changed files.</div>
                    ) : (
                      <ul className="tree-list">
                        {groupedGitFiles.changed.map((file) => (
                          <DiffFileListItem
                            key={file.path}
                            file={file}
                            selectedDiffPath={selectedDiffPath}
                            onOpenDiff={(diffFile) => handlers.onOpenGitDiff(diffFile.path, diffFile.repoRelativePath)}
                          />
                        ))}
                      </ul>
                    )}
                  </section>
                  <section>
                    <div className="section-title">New files</div>
                    {groupedGitFiles.added.length === 0 ? (
                      <div className="muted-note">No new files.</div>
                    ) : (
                      <ul className="tree-list">
                        {groupedGitFiles.added.map((file) => (
                          <DiffFileListItem
                            key={file.path}
                            file={file}
                            selectedDiffPath={selectedDiffPath}
                            onOpenDiff={(diffFile) => handlers.onOpenGitDiff(diffFile.path, diffFile.repoRelativePath)}
                          />
                        ))}
                      </ul>
                    )}
                  </section>
                </div>
              )}
            </section>
          ) : (
            <EmptyState
              title="Task explorer unavailable"
              body="The app needs to be running from inside the km-repo-tasks checkout so it can resolve the workspace root and discover epics/tasks automatically."
            />
          )}
        </div>
      </div>
    </aside>
  );
}
