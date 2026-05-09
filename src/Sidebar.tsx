import { type RefObject } from "react";
import { type TreeApi } from "react-arborist";
import type { EpicSummary, FileSearchResult, GitChangedFile, GitRepoStatus, ProjectTreeNode, SidebarView, TaskSummary } from "./types";
import type { DictationState } from "./hooks/useDictation";
import { EmptyState } from "./components";
import { FileSearchResults, ProjectTreePanel } from "./ProjectTreePanel";
import { useCommitAndPushAction } from "./hooks/useCommitAndPushAction";
import { DiffFileListItem } from "./DiffFileListItem";
import { EpicTaskGroup } from "./EpicTaskGroup";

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
  onOpenGitDiff: (path: string) => void;
  onToggleCockpit: () => void;
  onToggleDictation: () => void;
};

export function Sidebar({
  sidebarView,
  setSidebarView,
  isLiveCockpitOpen,
  dictationState,
  isDictationListening,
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
  dictationState: DictationState;
  isDictationListening: boolean;
  workspaceRoot: string | null;
  groupedEpics: { ongoing: EpicSummary[]; activeInitiatives: EpicSummary[]; completedInitiatives: EpicSummary[] };
  selectedEpicId: string | null;
  highlightedTaskPath: string | null;
  hideDone: boolean;
  setHideDone: React.Dispatch<React.SetStateAction<boolean>>;
  gitStatus: GitRepoStatus | null;
  isLoadingGitStatus: boolean;
  groupedGitFiles: { changed: GitChangedFile[]; added: GitChangedFile[] };
  selectedDiffPath: string | null;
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

  const { isCommittingAll, commitNotice, handleCommitAndPushAll } = useCommitAndPushAction(
    handlers.onCommitAndPushAll,
  );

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
        <div className="sidebar-actions">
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
        <button
          className={isDictationListening ? "dictation-btn listening" : "dictation-btn"}
          onMouseDown={(e) => e.preventDefault()}
          onClick={handlers.onToggleDictation}
          title={isDictationListening ? "Stop dictation (F5)" : "Start dictation (F5)"}
          aria-label={isDictationListening ? "Stop dictation" : "Start dictation"}
        >
          <svg viewBox="0 0 14 14" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
            <rect x="4" y="1" width="3" height="7" rx="1.5" />
            <rect x="7" y="4" width="3" height="7" rx="1.5" />
            <path d="M2 7v1a5 5 0 0 0 10 0V7" />
          </svg>
          {isDictationListening ? "Stop" : "Dictate"}
        </button>
        </div>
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
                            onOpenDiff={(diffFile) => handlers.onOpenGitDiff(diffFile.path)}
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
                            onOpenDiff={(diffFile) => handlers.onOpenGitDiff(diffFile.path)}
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
