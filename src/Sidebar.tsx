import { useEffect, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type RefObject } from "react";
import { Tree, type NodeApi, type TreeApi } from "react-arborist";
import type { EpicSummary, FileSearchResult, GitChangedFile, OpenSource, ProjectTreeNode, SidebarView, TaskSummary } from "./types";
import {
  computeEpicProgressPercent,
  dirnamePath,
  filterVisibleTasks,
  findProjectTreeNode,
  groupTasksByStatus,
} from "./parsers";
import { EmptyState, TaskProgressBar, TaskStatusBadge } from "./components";

// ---------------------------------------------------------------------------
// FileSearchResults
// ---------------------------------------------------------------------------

export function FileSearchResults({
  query,
  results,
  isSearching,
  onOpenFile,
}: {
  query: string;
  results: FileSearchResult[];
  isSearching: boolean;
  onOpenFile: (path: string) => void;
}) {
  if (isSearching) {
    return <EmptyState title="Searching files" body={`Looking for "${query.trim()}"...`} />;
  }

  if (results.length === 0) {
    return <EmptyState title="No files found" body={`No files matched "${query.trim()}".`} />;
  }

  return (
    <div className="file-search-results">
      <div className="file-search-summary">{results.length} result{results.length === 1 ? "" : "s"}</div>
      <ul className="tree-list">
        {results.map((result) => (
          <li key={result.path}>
            <button className="tree-button file-search-result" onClick={() => onOpenFile(result.path)}>
              <span className="tree-node-label">
                <span className="tree-node-icon file-node-icon">📄</span>
                <span className="tree-node-name">{result.name}</span>
              </span>
              <span className="tree-meta file-search-path">{result.relativePath}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------------
// ProjectTreeNodeRow + ProjectTreePanel
// ---------------------------------------------------------------------------

type ProjectTreePanelProps = {
  treeRef: RefObject<TreeApi<ProjectTreeNode> | null>;
  data: ProjectTreeNode[];
  rootPath: string;
  expandedPaths: string[];
  loadingDirectories: string[];
  onToggleDirectory: (path: string) => Promise<void>;
  onOpenFile: (path: string) => Promise<void>;
  onCreateDirectory: (parentPath: string) => void;
  onCreateMarkdownFile: (parentPath: string) => void;
  onCreateTextFile: (parentPath: string) => void;
  onDeleteEntry: (parentPath: string, targetPath: string, kind: "file" | "directory") => void;
  selection: string | null;
};

function ProjectTreeNodeRow({
  node,
  style,
  dragHandle,
  loadingDirectories,
  onOpenFile,
  onOpenCreateMenu,
}: {
  node: NodeApi<ProjectTreeNode>;
  style: CSSProperties;
  dragHandle?: (el: HTMLDivElement | null) => void;
  loadingDirectories: string[];
  onOpenFile: (path: string) => Promise<void>;
  onOpenCreateMenu: (menu: {
    createParentPath: string;
    deleteParentPath: string;
    targetPath: string;
    targetKind: "file" | "directory";
  }, event: ReactMouseEvent<HTMLButtonElement>) => void;
}) {
  const isLoading = loadingDirectories.includes(node.data.path);

  return (
    <div style={style} ref={dragHandle}>
      <button
        className={[
          "tree-button",
          "arborist-node-button",
          node.data.isDirectory ? "directory-node-button" : "file-node-button",
          node.isSelected ? "active" : "",
        ].filter(Boolean).join(" ")}
        onClick={() => {
          if (node.data.isDirectory) {
            node.toggle();
            return;
          }
          void onOpenFile(node.data.path);
        }}
        onContextMenu={(event) => onOpenCreateMenu({
          createParentPath: node.data.isDirectory ? node.data.path : dirnamePath(node.data.path),
          deleteParentPath: dirnamePath(node.data.path),
          targetPath: node.data.path,
          targetKind: node.data.isDirectory ? "directory" : "file",
        }, event)}
      >
        <span className="tree-node-label">
          <span className={node.data.isDirectory ? "tree-node-icon directory-node-icon" : "tree-node-icon file-node-icon"}>
            {node.data.isDirectory ? "📁" : "📄"}
          </span>
          <span className="tree-node-name">{node.data.name}</span>
        </span>
        {isLoading ? <span className="tree-meta tree-kind-badge directory-kind-badge">loading</span> : null}
      </button>
    </div>
  );
}

export function ProjectTreePanel({
  treeRef,
  data,
  rootPath,
  expandedPaths,
  loadingDirectories,
  onToggleDirectory,
  onOpenFile,
  onCreateDirectory,
  onCreateMarkdownFile,
  onCreateTextFile,
  onDeleteEntry,
  selection,
}: ProjectTreePanelProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 280, height: 320 });
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    createParentPath: string;
    deleteParentPath: string;
    targetPath: string;
    targetKind: "file" | "directory";
  } | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) {
        return;
      }
      setSize({
        width: Math.max(180, Math.floor(entry.contentRect.width)),
        height: Math.max(180, Math.floor(entry.contentRect.height)),
      });
    });

    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    expandedPaths.forEach((path) => {
      treeRef.current?.open(path);
    });
  }, [expandedPaths, treeRef]);

  useEffect(() => {
    if (!contextMenu) {
      return;
    }

    const close = () => setContextMenu(null);
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        close();
      }
    };

    window.addEventListener("click", close);
    window.addEventListener("contextmenu", close);
    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("contextmenu", close);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [contextMenu]);

  return (
    <div
      ref={containerRef}
      className="project-tree-panel"
      onContextMenu={(event) => {
        event.preventDefault();
        setContextMenu({
          x: event.clientX,
          y: event.clientY,
          createParentPath: rootPath,
          deleteParentPath: rootPath,
          targetPath: rootPath,
          targetKind: "directory",
        });
      }}
    >
      <Tree<ProjectTreeNode>
        ref={treeRef}
        data={data}
        width={size.width}
        height={size.height}
        rowHeight={28}
        indent={18}
        paddingTop={2}
        paddingBottom={2}
        overscanCount={6}
        selection={selection ?? undefined}
        idAccessor="id"
        childrenAccessor="children"
        disableDrag
        disableDrop
        disableEdit
        openByDefault={false}
        className="project-arborist"
        rowClassName="project-arborist-row"
        onToggle={(id) => {
          const node = findProjectTreeNode(data, id);
          if (node?.isDirectory) {
            void onToggleDirectory(node.path);
          }
        }}
      >
        {(props) => (
          <ProjectTreeNodeRow
            {...props}
            loadingDirectories={loadingDirectories}
            onOpenFile={onOpenFile}
            onOpenCreateMenu={(menu, event) => {
              event.preventDefault();
              event.stopPropagation();
              setContextMenu({ x: event.clientX, y: event.clientY, ...menu });
            }}
          />
        )}
      </Tree>
      {contextMenu ? (
        <div
          className="project-context-menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(event) => event.stopPropagation()}
        >
          <button className="project-context-menu-item" onClick={() => {
            onCreateDirectory(contextMenu.createParentPath);
            setContextMenu(null);
          }}>
            New folder
          </button>
          <button className="project-context-menu-item" onClick={() => {
            onCreateMarkdownFile(contextMenu.createParentPath);
            setContextMenu(null);
          }}>
            New .md file
          </button>
          <button className="project-context-menu-item" onClick={() => {
            onCreateTextFile(contextMenu.createParentPath);
            setContextMenu(null);
          }}>
            New .txt file
          </button>
          <button className="project-context-menu-item" onClick={() => {
            const rel = contextMenu.targetPath.startsWith(rootPath + "/")
              ? contextMenu.targetPath.slice(rootPath.length + 1)
              : contextMenu.targetPath;
            void navigator.clipboard.writeText(rel);
            setContextMenu(null);
          }}>
            Copy file path
          </button>
          {contextMenu.targetPath !== rootPath ? (
            <button className="project-context-menu-item danger-menu-item" onClick={() => {
              onDeleteEntry(contextMenu.deleteParentPath, contextMenu.targetPath, contextMenu.targetKind);
              setContextMenu(null);
            }}>
              {contextMenu.targetKind === "directory" ? "Delete folder" : "Delete file"}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// DiffFileListItem
// ---------------------------------------------------------------------------

export function DiffFileListItem({
  file,
  selectedDiffPath,
  onSelectDiffPath,
}: {
  file: GitChangedFile;
  selectedDiffPath: string | null;
  onSelectDiffPath: (path: string | null) => void;
}) {
  return (
    <li>
      <button
        type="button"
        className={selectedDiffPath === file.path ? "tree-button active task-button diff-file-row" : "tree-button task-button diff-file-row"}
        onClick={() => onSelectDiffPath(file.path)}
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
  currentUser,
  selectedTaskPath,
  onOpenTask,
  onOpenTaskArtifact,
  onRevealTask,
  onCopyTaskCommand,
}: {
  title: string;
  tasks: TaskSummary[];
  epicId: string;
  currentUser: string;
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
                  setContextMenu({ x: e.clientX, y: e.clientY, command: `/rh-task ${epicId}/${task.id}` });
                }}
              >
                <span className="task-button-main">
                  <span className="task-title-row">
                    {task.id} — {task.slug}
                    {task.lock && task.lock.owner !== currentUser ? (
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
                      ☑ Checklist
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

export function EpicTaskGroup({
  title,
  epics,
  selectedEpicId,
  selectedTaskPath,
  currentUser,
  hideCompletedTasks,
  headerActions,
  onToggleEpic,
  onOpenTask,
  onOpenTaskArtifact,
  onRevealTask,
  onCopyTaskCommand,
}: {
  title: string;
  epics: EpicSummary[];
  selectedEpicId: string | null;
  selectedTaskPath: string | null;
  currentUser: string;
  hideCompletedTasks: boolean;
  headerActions?: React.ReactNode;
  onToggleEpic: (epicId: string) => void;
  onOpenTask: (task: TaskSummary) => void;
  onOpenTaskArtifact: (task: TaskSummary, fileName: string) => void;
  onRevealTask: (taskPath: string) => void;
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
                  <TaskProgressBar percent={epicProgressPercent} progressText={`${epicProgressPercent}%`} />
                  <span className="tree-meta epic-progress-label">{epicProgressPercent}%</span>
                </span>
              </button>
              {selectedEpicId === epic.id ? (
                <ul className="tree-list nested">
                  <TaskBucket
                    title="Todo"
                    tasks={groupedTasks.todo}
                    epicId={epic.id}
                    currentUser={currentUser}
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
                    currentUser={currentUser}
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
                      currentUser={currentUser}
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
  onOpenFile: (path: string, source: OpenSource) => Promise<void>;
  onToggleDirectory: (path: string) => Promise<void>;
  onCreateDirectory: (parentPath: string) => void;
  onCreateMarkdownFile: (parentPath: string) => void;
  onCreateTextFile: (parentPath: string) => void;
  onDeleteEntry: (parentPath: string, targetPath: string, kind: "file" | "directory") => void;
  onRefreshWorkspaceSummary: () => void;
  onRefreshProjectTree: () => void;
  onToggleCockpit: () => void;
};

export function Sidebar({
  sidebarView,
  setSidebarView,
  isLiveCockpitOpen,
  currentUser,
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
  setSelectedDiffPath,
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
  currentUser: string;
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
                currentUser={currentUser}
                hideCompletedTasks={hideDone}
                onToggleEpic={handlers.onToggleEpic}
                onOpenTask={handlers.onOpenTask}
                onOpenTaskArtifact={handlers.onOpenTaskArtifact}
                onRevealTask={handlers.onRevealTask}
                onCopyTaskCommand={handleCopyTaskCommand}
              />
              <EpicTaskGroup
                title="Initiatives"
                epics={groupedEpics.activeInitiatives}
                selectedEpicId={selectedEpicId}
                selectedTaskPath={highlightedTaskPath}
                currentUser={currentUser}
                hideCompletedTasks={hideDone}
                onToggleEpic={handlers.onToggleEpic}
                onOpenTask={handlers.onOpenTask}
                onOpenTaskArtifact={handlers.onOpenTaskArtifact}
                onRevealTask={handlers.onRevealTask}
                onCopyTaskCommand={handleCopyTaskCommand}
              />
              <EpicTaskGroup
                title="Completed initiatives"
                epics={groupedEpics.completedInitiatives}
                selectedEpicId={selectedEpicId}
                selectedTaskPath={highlightedTaskPath}
                currentUser={currentUser}
                hideCompletedTasks={hideDone}
                onToggleEpic={handlers.onToggleEpic}
                onOpenTask={handlers.onOpenTask}
                onOpenTaskArtifact={handlers.onOpenTaskArtifact}
                onRevealTask={handlers.onRevealTask}
                onCopyTaskCommand={handleCopyTaskCommand}
              />
            </section>
          ) : sidebarView === "diff" ? (
            <section className="task-surface">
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
                            onSelectDiffPath={setSelectedDiffPath}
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
                            onSelectDiffPath={setSelectedDiffPath}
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
