import { type RefObject, useMemo } from "react";
import { type TreeApi } from "react-arborist";
import type { EpicSummary, FileSearchResult, ProjectTreeNode } from "../types";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import type { RootState } from "../store/store";
import {
  selectSelectedEpicId,
  selectHighlightedTaskPath,
} from "../store/selectors/selectionSelectors";
import {
  selectVisibleTabs,
  selectActiveTabId,
  selectIsLiveCockpitOpen,
} from "../store/selectors/tabsSelectors";
import {
  selectGitStatus,
  selectIsLoadingGitStatus,
  selectSelectedDiffPath,
} from "../store/selectors/gitSelectors";
import { sidebarViewChanged, hideDoneToggled } from "../store/slices/uiPrefsSlice";
import { epicSelected } from "../store/slices/selectionSlice";
import { gitDiffPathSelected } from "../store/slices/gitSlice";
import { gitDiffTabOpened } from "../store/slices/tabsSlice";
import { openFile, openTaskArtifactForTask, toggleCockpit } from "../store/thunks/tabsThunks";
import {
  revealFileInProjectBrowser,
  revealTaskPathInProjectBrowser,
  refreshWorkspaceSummary,
  refreshProjectTree,
  syncDirectoryOpenState,
} from "../store/thunks/workspaceThunks";
import {
  commitAndPushAllFromWorkspace,
  refreshGitStatusForWorkspace,
} from "../store/thunks/gitThunks";
import { openTaskByPath } from "../store/thunks/selectionThunks";
import {
  computeEpicProgressPercent,
  filterVisibleTasks,
  isCompletedEpic,
  isNewGitStatus,
  isOngoingEpic,
} from "../parsers";
import { buildProjectTree } from "../parsers";
import { EmptyState } from "../sharedComponents";
import { FileSearchResults, ProjectTreePanel } from "../components/ProjectTreePanel";
import { useCommitAndPushAction } from "../hooks/useCommitAndPushAction";
import { useDictation } from "../hooks/useDictation";
import { DiffFileListItem } from "../components/DiffFileListItem";
import { EpicTaskGroup } from "../components/EpicTaskGroup";
import { createEntryRequestSet, deleteEntryRequestSet } from "../store/slices/modalSlice";

// Sidebar — left panel (tasks / files / diff views + nav tabs)
//
// After T063.2 + T066.2: consumes Redux directly via useAppSelector/useAppDispatch.
// Only file-search state (local), refs, and dictation toggle remain as props.
// Create/delete modal state is dispatched to modalSlice directly.

export function Sidebar({
  isFileSearchVisible,
  setIsFileSearchVisible,
  fileSearchQuery,
  setFileSearchQuery,
  fileSearchResults,
  isSearchingFiles,
  projectTreeRef,
  fileSearchInputRef,
}: {
  isFileSearchVisible: boolean;
  setIsFileSearchVisible: React.Dispatch<React.SetStateAction<boolean>>;
  fileSearchQuery: string;
  setFileSearchQuery: React.Dispatch<React.SetStateAction<string>>;
  fileSearchResults: FileSearchResult[];
  isSearchingFiles: boolean;
  projectTreeRef: RefObject<TreeApi<ProjectTreeNode> | null>;
  fileSearchInputRef: RefObject<HTMLInputElement | null>;
}) {
  const dispatch = useAppDispatch();
  const { dictationState, toggleDictation } = useDictation();
  const isDictationListening = dictationState.kind === "listening";

  const sidebarView = useAppSelector((s: RootState) => s.uiPrefs.sidebarView);
  const workspaceRoot = useAppSelector((s: RootState) => s.workspace.summary?.root ?? null);
  const workspaceSummary = useAppSelector((s: RootState) => s.workspace.summary);
  const selectedEpicId = useAppSelector(selectSelectedEpicId);
  const highlightedTaskPath = useAppSelector(selectHighlightedTaskPath);
  const hideDone = useAppSelector((s: RootState) => s.uiPrefs.hideDone);
  const gitStatus = useAppSelector(selectGitStatus);
  const isLoadingGitStatus = useAppSelector(selectIsLoadingGitStatus);
  const selectedDiffPath = useAppSelector(selectSelectedDiffPath);
  const isLiveCockpitOpen = useAppSelector(selectIsLiveCockpitOpen);
  const directoryEntries = useAppSelector((s: RootState) => s.workspace.directoryEntries);
  const expandedPaths = useAppSelector((s: RootState) => s.workspace.expandedPaths);
  const loadingDirectories = useAppSelector((s: RootState) => s.workspace.loadingDirectories);
  const projectSelectedPath = useAppSelector((s: RootState) => s.workspace.projectSelectedPath);

  const groupedEpics = useMemo(() => {
    const epics = workspaceSummary?.epics ?? [];
    const visibleTaskCount = (epic: EpicSummary) => filterVisibleTasks(epic.tasks, hideDone).length;

    const ongoing = [...epics.filter(isOngoingEpic)]
      .filter((epic) => !hideDone || visibleTaskCount(epic) > 0)
      .sort(
        (left, right) =>
          computeEpicProgressPercent(left.tasks) - computeEpicProgressPercent(right.tasks),
      );
    const initiatives = epics.filter((epic) => !isOngoingEpic(epic));
    const activeInitiatives = initiatives
      .filter((epic) => !isCompletedEpic(epic))
      .filter((epic) => !hideDone || visibleTaskCount(epic) > 0);
    const completedInitiatives = initiatives.filter(isCompletedEpic);

    return {
      ongoing,
      activeInitiatives,
      completedInitiatives: hideDone ? [] : completedInitiatives,
    };
  }, [workspaceSummary, hideDone]);

  const groupedGitFiles = useMemo(() => {
    const files = gitStatus?.files ?? [];
    return {
      changed: files.filter((file) => !isNewGitStatus(file.status)),
      added: files.filter((file) => isNewGitStatus(file.status)),
    };
  }, [gitStatus]);

  const rootEntries = useMemo(
    () => (workspaceRoot ? (directoryEntries[workspaceRoot] ?? []) : []),
    [workspaceRoot, directoryEntries],
  );
  const projectTreeData = useMemo(
    () => buildProjectTree(rootEntries, directoryEntries),
    [rootEntries, directoryEntries],
  );

  const openTabs = useAppSelector(selectVisibleTabs);
  const activeTabId = useAppSelector(selectActiveTabId);
  // Tree selection: show revealed path (from reveal button) or
  // the currently active project-file tab path.
  const treeSelection = useMemo(() => {
    if (projectSelectedPath) return projectSelectedPath;
    const activeProjectTab = openTabs.find(
      (tab) => tab.id === activeTabId && tab.kind === "project-file",
    );
    return activeProjectTab?.path ?? null;
  }, [projectSelectedPath, openTabs, activeTabId]);

  const hasWorkspace = workspaceRoot !== null;

  // --- Commit-and-push with UI state ---

  const commitFn = () => dispatch(commitAndPushAllFromWorkspace()).unwrap();
  const { isCommittingAll, commitNotice, handleCommitAndPushAll } =
    useCommitAndPushAction(commitFn);

  function handleCopyTaskCommand(command: string) {
    navigator.clipboard.writeText(command).catch(() => {});
  }

  return (
    <aside className="left-sidebar panel">
      <div className="panel-header">
        <div className="tab-strip">
          <button
            className={sidebarView === "tasks" ? "tab active" : "tab"}
            onClick={() => dispatch(sidebarViewChanged("tasks"))}
          >
            Tasks
          </button>
          <button
            className={sidebarView === "project" ? "tab active" : "tab"}
            onClick={() => dispatch(sidebarViewChanged("project"))}
          >
            Files
          </button>
          <button
            className={sidebarView === "diff" ? "tab active" : "tab"}
            onClick={() => dispatch(sidebarViewChanged("diff"))}
          >
            Diff
          </button>
        </div>
        <div className="sidebar-actions">
          <button
            className={isLiveCockpitOpen ? "cockpit-launch-btn open" : "cockpit-launch-btn"}
            onClick={() => dispatch(toggleCockpit())}
            title="Open live cockpit"
            aria-label="Open live cockpit"
          >
            <svg
              viewBox="0 0 14 14"
              width="12"
              height="12"
              aria-hidden="true"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
            >
              <circle cx="7" cy="7" r="5.5" />
              <path d="M7 7 l2.0-2.4" />
              <circle cx="7" cy="7" r="1.1" fill="currentColor" stroke="none" />
            </svg>
            Cockpit
          </button>
          <button
            className={isDictationListening ? "dictation-btn listening" : "dictation-btn"}
            onMouseDown={(e) => e.preventDefault()}
            onClick={toggleDictation}
            title={isDictationListening ? "Stop dictation (F5)" : "Start dictation (F5)"}
            aria-label={isDictationListening ? "Stop dictation" : "Start dictation"}
          >
            <svg
              viewBox="0 0 14 14"
              width="12"
              height="12"
              aria-hidden="true"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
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
                          autoCorrect="off"
                          autoComplete="off"
                          spellCheck={false}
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
                          <circle
                            cx="7"
                            cy="7"
                            r="4.2"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.4"
                          />
                          <path
                            d="M10.4 10.4 13.2 13.2"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.4"
                            strokeLinecap="round"
                          />
                        </svg>
                      </button>
                    )}
                    <button
                      className="secondary-button compact-button icon-button"
                      onClick={() => dispatch(refreshProjectTree({}))}
                      title="Refresh files"
                      aria-label="Refresh files"
                    >
                      <svg viewBox="0 0 16 16" aria-hidden="true">
                        <path
                          d="M13 3.5v3h-3"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.4"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                        <path
                          d="M12.4 6A5 5 0 1 0 13 9.5"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.4"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </button>
                  </div>
                </div>
                {isFileSearchVisible && fileSearchQuery.trim() ? (
                  <FileSearchResults
                    query={fileSearchQuery}
                    results={fileSearchResults}
                    isSearching={isSearchingFiles}
                    onOpenFile={(path) => void dispatch(openFile({ path, source: "project" }))}
                  />
                ) : (
                  <ProjectTreePanel
                    treeRef={projectTreeRef}
                    data={projectTreeData}
                    rootPath={workspaceRoot!}
                    expandedPaths={expandedPaths}
                    loadingDirectories={loadingDirectories}
                    onToggleDirectory={async (path: string, isOpen: boolean) => {
                      await dispatch(syncDirectoryOpenState({ path, isOpen }));
                    }}
                    onOpenFile={async (path) => {
                      await dispatch(openFile({ path, source: "project" }));
                    }}
                    onCreateDirectory={(parentPath) =>
                      dispatch(createEntryRequestSet({ parentPath, kind: "directory", value: "" }))
                    }
                    onCreateMarkdownFile={(parentPath) =>
                      dispatch(createEntryRequestSet({ parentPath, kind: "md", value: "" }))
                    }
                    onCreateTextFile={(parentPath) =>
                      dispatch(createEntryRequestSet({ parentPath, kind: "txt", value: "" }))
                    }
                    onDeleteEntry={(parentPath, targetPath, kind) =>
                      dispatch(deleteEntryRequestSet({ parentPath, targetPath, kind }))
                    }
                    projectSelectedPath={treeSelection}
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
                    onClick={() => dispatch(refreshWorkspaceSummary())}
                    title="Refresh tasks"
                    aria-label="Refresh tasks"
                  >
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path
                        d="M13 3.5v3h-3"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.4"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                      <path
                        d="M12.4 6A5 5 0 1 0 13 9.5"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.4"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </button>
                  <button
                    className={
                      hideDone
                        ? "secondary-button compact-button icon-button active-toggle"
                        : "secondary-button compact-button icon-button"
                    }
                    onClick={() => dispatch(hideDoneToggled())}
                    title={hideDone ? "Show done" : "Hide done"}
                    aria-label={hideDone ? "Show done" : "Hide done"}
                  >
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path
                        d="M2.5 3.5h11l-4.3 5v3.1l-2.4 1.4V8.5z"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.4"
                        strokeLinejoin="round"
                      />
                      {hideDone ? (
                        <path
                          d="M3 13 13 3"
                          stroke="currentColor"
                          strokeWidth="1.6"
                          strokeLinecap="round"
                        />
                      ) : null}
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
                onToggleEpic={(epicId) => dispatch(epicSelected(epicId))}
                onOpenTask={(task) => dispatch(openTaskByPath({ taskPath: task.path }))}
                onOpenTaskArtifact={(task, fileName) =>
                  dispatch(openTaskArtifactForTask({ task, fileName }))
                }
                onRevealTask={(taskPath) =>
                  dispatch(revealTaskPathInProjectBrowser({ taskPath }))
                }
                onRevealEpic={(epicPath) =>
                  dispatch(revealFileInProjectBrowser({ filePath: epicPath }))
                }
                onOpenFile={async (path, source) => {
                  await dispatch(openFile({ path, source }));
                }}
                onCopyTaskCommand={handleCopyTaskCommand}
              />
              <EpicTaskGroup
                title="Initiatives"
                epics={groupedEpics.activeInitiatives}
                selectedEpicId={selectedEpicId}
                selectedTaskPath={highlightedTaskPath}
                hideCompletedTasks={hideDone}
                onToggleEpic={(epicId) => dispatch(epicSelected(epicId))}
                onOpenTask={(task) => dispatch(openTaskByPath({ taskPath: task.path }))}
                onOpenTaskArtifact={(task, fileName) =>
                  dispatch(openTaskArtifactForTask({ task, fileName }))
                }
                onRevealTask={(taskPath) =>
                  dispatch(revealTaskPathInProjectBrowser({ taskPath }))
                }
                onRevealEpic={(epicPath) =>
                  dispatch(revealFileInProjectBrowser({ filePath: epicPath }))
                }
                onOpenFile={async (path, source) => {
                  await dispatch(openFile({ path, source }));
                }}
                onCopyTaskCommand={handleCopyTaskCommand}
              />
              <EpicTaskGroup
                title="Completed initiatives"
                epics={groupedEpics.completedInitiatives}
                selectedEpicId={selectedEpicId}
                selectedTaskPath={highlightedTaskPath}
                hideCompletedTasks={hideDone}
                onToggleEpic={(epicId) => dispatch(epicSelected(epicId))}
                onOpenTask={(task) => dispatch(openTaskByPath({ taskPath: task.path }))}
                onOpenTaskArtifact={(task, fileName) =>
                  dispatch(openTaskArtifactForTask({ task, fileName }))
                }
                onRevealTask={(taskPath) =>
                  dispatch(revealTaskPathInProjectBrowser({ taskPath }))
                }
                onRevealEpic={(epicPath) =>
                  dispatch(revealFileInProjectBrowser({ filePath: epicPath }))
                }
                onOpenFile={async (path, source) => {
                  await dispatch(openFile({ path, source }));
                }}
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
                    onClick={() => void dispatch(refreshGitStatusForWorkspace())}
                    title="Refresh diff"
                    aria-label="Refresh diff"
                    disabled={isLoadingGitStatus}
                  >
                    {isLoadingGitStatus ? (
                      "…"
                    ) : (
                      <svg viewBox="0 0 16 16" aria-hidden="true">
                        <path
                          d="M13 3.5v3h-3"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.4"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                        <path
                          d="M12.4 6A5 5 0 1 0 13 9.5"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.4"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    )}
                  </button>
                  <button
                    className={
                      isCommittingAll
                        ? "secondary-button compact-button diff-commit-button in-progress"
                        : "secondary-button compact-button diff-commit-button"
                    }
                    onClick={() => {
                      void handleCommitAndPushAll();
                    }}
                    disabled={isCommittingAll || !gitStatus || gitStatus.files.length === 0}
                    title="Commit and push all changed files"
                  >
                    {isCommittingAll ? (
                      <span className="diff-commit-button-label">
                        <span className="button-spinner" aria-hidden="true" /> Committing…
                      </span>
                    ) : (
                      "Commit & Push All"
                    )}
                  </button>
                </div>
              </div>
              {commitNotice ? (
                <div className={`diff-status-note ${commitNotice.tone}`}>
                  {commitNotice.message}
                </div>
              ) : null}
              {isLoadingGitStatus ? (
                <EmptyState title="Loading git status" body="Inspecting changed files…" />
              ) : !gitStatus ? (
                <EmptyState
                  title="No git repo in context"
                  body="The current workspace context is not inside a git repository the diff viewer can inspect."
                />
              ) : gitStatus.files.length === 0 ? (
                <EmptyState
                  title="Working tree clean"
                  body="No modified, staged, or untracked files were found for the current repo context."
                />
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
                            onOpenDiff={(diffFile) => {
                              dispatch(gitDiffPathSelected(diffFile.path));
                              dispatch(gitDiffTabOpened({ path: diffFile.path }));
                            }}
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
                            onOpenDiff={(diffFile) => {
                              dispatch(gitDiffPathSelected(diffFile.path));
                              dispatch(gitDiffTabOpened({ path: diffFile.path }));
                            }}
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
