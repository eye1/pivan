import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type TreeApi } from "react-arborist";
import { type FileSearchResult, type GitChangedFile, type ProjectTreeNode } from "../types";
import { shallowEqual } from "react-redux";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import type { RootState } from "../store/store";
import {
  selectSelectedEpicId,
  selectHighlightedTaskPath,
} from "../store/selectors/selectionSelectors";
import {
  selectAllReposGitStatus,
  selectIsLoadingAllReposGitStatus,
  selectSelectedDiffPath,
  selectReposWithChanges,
} from "../store/selectors/gitSelectors";
import { sidebarViewChanged, hideDoneToggled } from "../store/slices/uiPrefsSlice";
import { epicSelected } from "../store/slices/selectionSlice";
import { gitDiffPathSelected } from "../store/slices/gitSlice";
import { gitDiffTabOpened } from "../store/slices/tabsSlice";
import {
  openFile,
  openFileWithSystemApp,
  openTaskArtifactForTask,
} from "../store/thunks/tabsThunks";
import {
  revealFileInProjectBrowser,
  revealTaskPathInProjectBrowser,
  refreshWorkspaceSummary,
  refreshProjectTree,
  syncDirectoryOpenState,
} from "../store/thunks/workspaceThunks";
import {
  commitAndPushRepo,
  commitAndPushSelectedRepo,
  loadAllGitStatus,
} from "../store/thunks/gitThunks";
import { requestHarnessGitCleanup } from "../store/harnessGitCleanupScheduler";
import { openTaskByPath } from "../store/thunks/selectionThunks";
import { buildProjectTree } from "../parsers";
import { groupSidebarEpics } from "../lib/sidebarTaskGroups";
import { EmptyState } from "../sharedComponents";
import { FileSearchResults } from "../components/FileSearchResults";
import { ProjectTreePanel } from "../components/ProjectTreePanel";
import { EpicTaskGroup } from "../components/EpicTaskGroup";
import { DiffRepoGroup } from "../components/DiffRepoGroup";
import { createEntryRequestSet, deleteEntryRequestSet } from "../store/slices/modalSlice";
import { PiSessionsSidebarPane } from "./PiSessionPanel";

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

  const sidebarView = useAppSelector((s: RootState) => s.uiPrefs.sidebarView);
  const workspaceRoot = useAppSelector((s: RootState) => s.workspace.summary?.root ?? null);
  const workspaceSummary = useAppSelector((s: RootState) => s.workspace.summary);
  const selectedEpicId = useAppSelector(selectSelectedEpicId);
  const highlightedTaskPath = useAppSelector(selectHighlightedTaskPath);
  const hideDone = useAppSelector((s: RootState) => s.uiPrefs.hideDone);
  const allReposGitStatus = useAppSelector(selectAllReposGitStatus);
  const reposWithChanges = useAppSelector(selectReposWithChanges, shallowEqual);
  const isLoadingAllReposGitStatus = useAppSelector(selectIsLoadingAllReposGitStatus);
  const selectedDiffPath = useAppSelector(selectSelectedDiffPath);
  const skipNextDiffEffectCleanupRef = useRef(false);

  const requestDiffSurfaceCleanup = useCallback(() => {
    requestHarnessGitCleanup(dispatch, workspaceRoot ?? "diff-sidebar", { bypassCooldown: true });
  }, [dispatch, workspaceRoot]);

  const activateDiffSidebar = useCallback(() => {
    if (sidebarView !== "diff") {
      skipNextDiffEffectCleanupRef.current = true;
      requestDiffSurfaceCleanup();
    }
    dispatch(sidebarViewChanged("diff"));
  }, [dispatch, requestDiffSurfaceCleanup, sidebarView]);

  const activatePiSessionsSidebar = useCallback(() => {
    dispatch(sidebarViewChanged("pi-sessions"));
  }, [dispatch]);

  useEffect(() => {
    if (sidebarView !== "diff") return;
    if (skipNextDiffEffectCleanupRef.current) {
      skipNextDiffEffectCleanupRef.current = false;
      return;
    }
    requestDiffSurfaceCleanup();
  }, [requestDiffSurfaceCleanup, sidebarView]);

  const directoryEntries = useAppSelector((s: RootState) => s.workspace.directoryEntries);
  const expandedPaths = useAppSelector((s: RootState) => s.workspace.expandedPaths);
  const loadingDirectories = useAppSelector((s: RootState) => s.workspace.loadingDirectories);
  const projectSelectedPath = useAppSelector((s: RootState) => s.workspace.projectSelectedPath);

  const groupedEpics = useMemo(
    () => groupSidebarEpics(workspaceSummary?.epics ?? [], hideDone),
    [workspaceSummary, hideDone],
  );

  const rootEntries = useMemo(
    () => (workspaceRoot ? (directoryEntries[workspaceRoot] ?? []) : []),
    [workspaceRoot, directoryEntries],
  );
  const projectTreeData = useMemo(
    () => buildProjectTree(rootEntries, directoryEntries),
    [rootEntries, directoryEntries],
  );

  // Tree selection: only the explicitly revealed path (reveal button or task click).
  // Removed active-tab fallback — auto-expanding the tree on every tab switch forced
  // ancestor directories open and made them impossible to collapse.
  const treeSelection = projectSelectedPath;

  const hasWorkspace = workspaceRoot !== null;
  const [expandedRepoRoots, setExpandedRepoRoots] = useState<Record<string, boolean>>({});

  const repoGroups = useMemo(
    () =>
      reposWithChanges.map((repoStatus) => {
        const autoExpanded = repoStatus.files.some((file) => file.path === selectedDiffPath);
        return {
          repoStatus,
          isExpanded: expandedRepoRoots[repoStatus.repoRoot] ?? autoExpanded,
        };
      }),
    [reposWithChanges, selectedDiffPath, expandedRepoRoots],
  );

  const allReposExpanded = repoGroups.length > 0 && repoGroups.every((group) => group.isExpanded);

  function toggleAllRepoGroups() {
    const nextExpanded = !allReposExpanded;
    setExpandedRepoRoots(
      Object.fromEntries(repoGroups.map(({ repoStatus }) => [repoStatus.repoRoot, nextExpanded])),
    );
  }

  function formatRepoLabel(repoStatus: (typeof reposWithChanges)[number]) {
    return repoStatus.displayName || repoStatus.repoRoot.split("/").pop() || repoStatus.repoRoot;
  }

  function handleCopyTaskCommand(command: string) {
    navigator.clipboard.writeText(command).catch(() => {});
  }

  const fileContextMenuHandlers = workspaceRoot
    ? {
        rootPath: workspaceRoot,
        onOpenWithSystemApp: async (path: string) => {
          await dispatch(openFileWithSystemApp({ path }));
        },
        onCreateDirectory: (parentPath: string) =>
          dispatch(createEntryRequestSet({ parentPath, kind: "directory", value: "" })),
        onCreateMarkdownFile: (parentPath: string) =>
          dispatch(createEntryRequestSet({ parentPath, kind: "md", value: "" })),
        onCreateTextFile: (parentPath: string) =>
          dispatch(createEntryRequestSet({ parentPath, kind: "txt", value: "" })),
        onDeleteEntry: (parentPath: string, targetPath: string, kind: "file" | "directory") =>
          dispatch(deleteEntryRequestSet({ parentPath, targetPath, kind })),
      }
    : null;

  return (
    <aside className="left-sidebar panel">
      <div className="panel-header">
        <div className="tab-strip">
          <button
            className={
              sidebarView === "tasks" ? "tab sidebar-tab-button active" : "tab sidebar-tab-button"
            }
            onClick={() => dispatch(sidebarViewChanged("tasks"))}
            title="Tasks (⌘1)"
            aria-label="Tasks (⌘1)"
          >
            <span className="tab-icon" aria-hidden="true">
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6">
                <path d="M4 4.5h8" strokeLinecap="round" />
                <path d="M4 8h8" strokeLinecap="round" />
                <path d="M4 11.5h5" strokeLinecap="round" />
                <circle cx="2.5" cy="4.5" r="0.7" fill="currentColor" stroke="none" />
                <circle cx="2.5" cy="8" r="0.7" fill="currentColor" stroke="none" />
                <circle cx="2.5" cy="11.5" r="0.7" fill="currentColor" stroke="none" />
              </svg>
            </span>
            <span className="tab-shortcut" aria-hidden="true">
              ⌘1
            </span>
          </button>
          <button
            className={
              sidebarView === "project" ? "tab sidebar-tab-button active" : "tab sidebar-tab-button"
            }
            onClick={() => dispatch(sidebarViewChanged("project"))}
            title="Files (⌘2)"
            aria-label="Files (⌘2)"
          >
            <span className="tab-icon" aria-hidden="true">
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path
                  d="M2.5 4.25c0-.7.55-1.25 1.25-1.25h3l1.25 1.5h4.25c.7 0 1.25.55 1.25 1.25v6c0 .7-.55 1.25-1.25 1.25h-8.5c-.7 0-1.25-.55-1.25-1.25z"
                  strokeLinejoin="round"
                />
                <path d="M2.8 6.2h10.4" strokeLinecap="round" />
              </svg>
            </span>
            <span className="tab-shortcut" aria-hidden="true">
              ⌘2
            </span>
          </button>
          <button
            className={
              sidebarView === "diff" ? "tab sidebar-tab-button active" : "tab sidebar-tab-button"
            }
            onClick={activateDiffSidebar}
            title="Diff (⌘3)"
            aria-label="Diff (⌘3)"
          >
            <span className="tab-icon" aria-hidden="true">
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M5 3.5v9" strokeLinecap="round" />
                <path d="M11 3.5v9" strokeLinecap="round" />
                <path d="M3.5 6 5 4.5 6.5 6" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M9.5 10 11 11.5 12.5 10" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </span>
            <span className="tab-shortcut" aria-hidden="true">
              ⌘3
            </span>
          </button>
          <button
            className={
              sidebarView === "pi-sessions"
                ? "tab sidebar-tab-button active"
                : "tab sidebar-tab-button"
            }
            onClick={activatePiSessionsSidebar}
            title="Pi Sessions (⌘4)"
            aria-label="Pi Sessions (⌘4)"
          >
            <span className="tab-icon" aria-hidden="true">
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M3.2 4.5h9.6v5.4H3.2z" strokeLinejoin="round" />
                <path d="M5 12.2h6" strokeLinecap="round" />
                <path d="M6.2 9.9 5.6 12.2" strokeLinecap="round" />
                <path d="M9.8 9.9 10.4 12.2" strokeLinecap="round" />
                <path d="M6 6.2h.01" strokeLinecap="round" />
                <path d="M10 6.2h.01" strokeLinecap="round" />
                <path d="M6.5 8.2h3" strokeLinecap="round" />
              </svg>
            </span>
            <span className="tab-shortcut" aria-hidden="true">
              ⌘4
            </span>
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
                    fileContextMenuHandlers={fileContextMenuHandlers!}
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
                    onOpenWithSystemApp={async (path) => {
                      await dispatch(openFileWithSystemApp({ path }));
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
                onRevealTask={(taskPath) => dispatch(revealTaskPathInProjectBrowser({ taskPath }))}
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
                onRevealTask={(taskPath) => dispatch(revealTaskPathInProjectBrowser({ taskPath }))}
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
                onRevealTask={(taskPath) => dispatch(revealTaskPathInProjectBrowser({ taskPath }))}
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
                    onClick={() => {
                      requestHarnessGitCleanup(dispatch, workspaceRoot ?? "diff-refresh", {
                        bypassCooldown: true,
                      });
                      void dispatch(loadAllGitStatus());
                    }}
                    title="Refresh diff"
                    aria-label="Refresh diff"
                    disabled={isLoadingAllReposGitStatus}
                  >
                    {isLoadingAllReposGitStatus ? (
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
                    className="secondary-button compact-button icon-button"
                    onClick={toggleAllRepoGroups}
                    disabled={reposWithChanges.length === 0}
                    title={allReposExpanded ? "Collapse all repos" : "Expand all repos"}
                    aria-label={allReposExpanded ? "Collapse all repos" : "Expand all repos"}
                  >
                    {allReposExpanded ? (
                      <svg viewBox="0 0 16 16" aria-hidden="true">
                        <path
                          d="M4 9.5 8 6 12 9.5"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.4"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                        <path
                          d="M4 13 8 9.5 12 13"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.4"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    ) : (
                      <svg viewBox="0 0 16 16" aria-hidden="true">
                        <path
                          d="M4 6.5 8 10 12 6.5"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.4"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                        <path
                          d="M4 3 8 6.5 12 3"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.4"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    )}
                  </button>
                </div>
              </div>
              {allReposGitStatus === null ? (
                <EmptyState
                  title="Loading git status"
                  body="Inspecting changed files across repos…"
                />
              ) : reposWithChanges.length === 0 ? (
                <EmptyState
                  title="Working tree clean across all repos"
                  body="No modified, staged, or untracked files were found in the workspace root or nested repos."
                />
              ) : (
                <div className="diff-file-groups">
                  {isLoadingAllReposGitStatus ? (
                    <div className="muted-note">Refreshing repo diffs…</div>
                  ) : null}
                  {repoGroups.map(({ repoStatus, isExpanded }) => (
                    <DiffRepoGroup
                      key={repoStatus.repoRoot}
                      label={formatRepoLabel(repoStatus)}
                      repoStatus={repoStatus}
                      selectedDiffPath={selectedDiffPath}
                      isExpanded={isExpanded}
                      showCommitAction={repoStatus.repoRoot === workspaceRoot}
                      onToggleExpanded={() =>
                        setExpandedRepoRoots((prev) => ({
                          ...prev,
                          [repoStatus.repoRoot]: !isExpanded,
                        }))
                      }
                      onOpenDiff={(diffFile) => {
                        dispatch(gitDiffPathSelected(diffFile.path));
                        dispatch(gitDiffTabOpened({ path: diffFile.path }));
                      }}
                      onRevealFile={(diffFile: GitChangedFile) =>
                        dispatch(revealFileInProjectBrowser({ filePath: diffFile.path }))
                      }
                      onCommitAndPush={() =>
                        dispatch(commitAndPushRepo(repoStatus.repoRoot)).unwrap()
                      }
                      onCommitSelected={(selectedPaths, message) =>
                        dispatch(
                          commitAndPushSelectedRepo({
                            path: repoStatus.repoRoot,
                            selectedPaths,
                            message,
                          }),
                        ).unwrap()
                      }
                      fileContextMenuHandlers={fileContextMenuHandlers ?? undefined}
                    />
                  ))}
                </div>
              )}
            </section>
          ) : sidebarView === "pi-sessions" ? (
            <PiSessionsSidebarPane />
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
