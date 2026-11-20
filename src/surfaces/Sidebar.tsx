import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { type TreeApi } from "react-arborist";
import { type FileSearchResult, type ProjectTreeNode } from "../types";
import { type GitChangedFile } from "../shared/git";
import { shallowEqual } from "react-redux";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import type { RootState } from "../store/store";
import { selectSelectedEpicId } from "../features/workspace/state/selectionSelectors";
import {
  selectAllReposGitStatus,
  selectIsLoadingAllReposGitStatus,
  selectSelectedDiffPath,
  selectReposWithChanges,
  gitRepositoryRevealReason,
} from "../features/git/state/gitSelectors";
import {
  sidebarViewChanged,
  filesSubtabChanged,
  hideDoneToggled,
} from "../store/slices/uiPrefsSlice";
import { epicSelected } from "../features/workspace/state/selectionSlice";
import { gitDiffPathSelected } from "../features/git/state/gitSlice";
import { gitDiffTabOpened } from "../features/editor/state/tabsSlice";
import { openFile, openFileWithSystemApp } from "../features/editor/commands";
import {
  revealFileInProjectBrowser,
  syncDirectoryOpenState,
  refreshWorkspaceFiles,
} from "../features/workspace";
import { commitAndPushRepo, commitAndPushSelectedRepo } from "../features/git/commands";
import { requestHarnessGitCleanup } from "../features/git/state/explicitCleanup";
import { buildProjectTree } from "../features/workspace/model/project-tree";
import { groupSidebarEpics } from "../features/workspace/model/sidebarTaskGroups";
import { EmptyState } from "../sharedComponents";
import { FileSearchResults } from "../features/workspace/ui/FileSearchResults";
import { ProjectTreePanel } from "../features/workspace/ui/ProjectTreePanel";
import { SourcesTreePanel } from "../features/workspace/ui/SourcesTreePanel";
import { BuiltInsPanel } from "../features/workspace/ui/BuiltInsPanel";
import { StorageUsageFooter } from "../features/workspace/ui/StorageUsageFooter";
import { EpicTaskGroup } from "../features/workspace/ui/EpicTaskGroup";
import { DiffRepoGroup } from "../features/git/ui/DiffRepoGroup";
import {
  createEntryRequestSet,
  deleteEntryRequestSet,
} from "../features/workspace/state/modalSlice";
import { PiSessionsSidebarPane } from "./PiSessionPanel";

// Sidebar — left panel (tasks / files / diff views + nav tabs)
//
// After T063.2 + T066.2: consumes Redux directly via useAppSelector/useAppDispatch.
// Only file-search state (local) and refs remain as props.
// Create/delete modal state is dispatched to modalSlice directly.

// Keep stable file actions outside the catalog projection's lexical scope.
function useGroupedSidebarEpics(hideDone: boolean) {
  const workspaceSummary = useAppSelector((s: RootState) => s.workspace.summary);
  return useMemo(
    () => groupSidebarEpics(workspaceSummary?.epics ?? [], hideDone),
    [workspaceSummary, hideDone],
  );
}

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
  const sidebarHidden = useAppSelector((s) => s.uiPrefs.sidebarHidden);
  const gitReveal = useAppSelector((s) => s.uiPrefs.gitRepositoryReveal);
  const filesSubtab = useAppSelector((s: RootState) => s.uiPrefs.filesSubtab);
  const browserRevealRevision = useAppSelector((s) => s.uiPrefs.fileBrowserRevealRevision);
  const previousRevealRevision = useRef(browserRevealRevision);
  useEffect(() => {
    if (browserRevealRevision !== previousRevealRevision.current) setIsFileSearchVisible(false);
    previousRevealRevision.current = browserRevealRevision;
  }, [browserRevealRevision, setIsFileSearchVisible]);
  const workspaceRoot = useAppSelector((s: RootState) => s.workspace.summary?.root ?? null);
  const selectedEpicId = useAppSelector(selectSelectedEpicId);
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
  const filesRefreshing = useAppSelector((s) => s.workspace.filesRefreshing);
  const projectSelectedPath = useAppSelector((s: RootState) => s.workspace.projectSelectedPath);

  const groupedEpics = useGroupedSidebarEpics(hideDone);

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

  const repoGroups = useMemo(() => {
    const controlIndex = reposWithChanges.findIndex((repo) => repo.rootKind === "harness-control");
    const displayRepos =
      controlIndex > 0
        ? [
            reposWithChanges[controlIndex],
            ...reposWithChanges.slice(0, controlIndex),
            ...reposWithChanges.slice(controlIndex + 1),
          ]
        : reposWithChanges;
    return displayRepos.map((repoStatus) => {
      const autoExpanded = repoStatus.files.some((file) => file.path === selectedDiffPath);
      return {
        repoStatus,
        isExpanded: expandedRepoRoots[repoStatus.repoRoot] ?? autoExpanded,
      };
    });
  }, [reposWithChanges, selectedDiffPath, expandedRepoRoots]);

  const repoNodes = useRef(new Map<string, HTMLElement>());
  const consumedGitReveal = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (!gitReveal || consumedGitReveal.current === gitReveal.revision) return;
    const { repoRoot, revision } = gitReveal;
    if (
      gitReveal.workspaceRoot !== workspaceRoot ||
      sidebarHidden ||
      sidebarView !== "diff" ||
      gitRepositoryRevealReason(reposWithChanges, repoRoot)
    ) {
      consumedGitReveal.current = revision;
      return;
    }
    // First commit expansion, then scroll the real group node after that render.
    if (expandedRepoRoots[repoRoot] !== true) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- Explicit reveal must commit expansion before the next render scrolls the real node and consumes this revision.
      setExpandedRepoRoots((previous) => ({ ...previous, [repoRoot]: true }));
      return;
    }
    consumedGitReveal.current = revision;
    repoNodes.current.get(repoRoot)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [gitReveal, workspaceRoot, sidebarHidden, sidebarView, reposWithChanges, expandedRepoRoots]);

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

  const handleToggleProjectDirectory = useCallback(
    async (path: string, isOpen: boolean) => {
      await dispatch(syncDirectoryOpenState({ path, isOpen }));
    },
    [dispatch],
  );

  const handleOpenProjectFile = useCallback(
    async (path: string) => {
      await dispatch(openFile({ path, source: "project" }));
    },
    [dispatch],
  );

  const handleOpenWithSystemApp = useCallback(
    async (path: string) => {
      await dispatch(openFileWithSystemApp({ path }));
    },
    [dispatch],
  );

  const handleCreateDirectory = useCallback(
    (parentPath: string) =>
      dispatch(createEntryRequestSet({ parentPath, kind: "directory", value: "" })),
    [dispatch],
  );

  const handleCreateMarkdownFile = useCallback(
    (parentPath: string) => dispatch(createEntryRequestSet({ parentPath, kind: "md", value: "" })),
    [dispatch],
  );

  const handleCreateTextFile = useCallback(
    (parentPath: string) => dispatch(createEntryRequestSet({ parentPath, kind: "txt", value: "" })),
    [dispatch],
  );

  const handleDeleteEntry = useCallback(
    (parentPath: string, targetPath: string, kind: "file" | "directory") =>
      dispatch(deleteEntryRequestSet({ parentPath, targetPath, kind })),
    [dispatch],
  );

  const fileContextMenuHandlers = useMemo(
    () =>
      workspaceRoot
        ? {
            rootPath: workspaceRoot,
            onOpenWithSystemApp: handleOpenWithSystemApp,
            onCreateDirectory: handleCreateDirectory,
            onCreateMarkdownFile: handleCreateMarkdownFile,
            onCreateTextFile: handleCreateTextFile,
            onDeleteEntry: handleDeleteEntry,
          }
        : null,
    [
      handleCreateDirectory,
      handleCreateMarkdownFile,
      handleCreateTextFile,
      handleDeleteEntry,
      handleOpenWithSystemApp,
      workspaceRoot,
    ],
  );

  return (
    <aside className="left-sidebar panel">
      <div className="panel-header">
        <div className="tab-strip">
          <button
            className={
              sidebarView === "pi-sessions"
                ? "tab sidebar-tab-button active"
                : "tab sidebar-tab-button"
            }
            onClick={activatePiSessionsSidebar}
            title="AI Sessions (⌘1)"
            aria-label="AI Sessions (⌘1)"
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
              sidebarView === "tasks" ? "tab sidebar-tab-button active" : "tab sidebar-tab-button"
            }
            onClick={() => dispatch(sidebarViewChanged("tasks"))}
            title="Epics (⌘4)"
            aria-label="Epics (⌘4)"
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
              ⌘4
            </span>
          </button>
        </div>
      </div>

      <div className="panel-body sidebar-body">
        <div className="sidebar-scroll-section">
          <section
            className="project-tree-section"
            hidden={sidebarView !== "project"}
            inert={sidebarView !== "project"}
          >
            <div className="section-title no-margin">Files</div>
            <div className="files-subtabs" role="tablist" aria-label="Files browser">
              {(["workspace", "sources", "built-ins"] as const).map((subtab, index, subtabs) => (
                <button
                  key={subtab}
                  id={`files-${subtab}-tab`}
                  role="tab"
                  aria-selected={filesSubtab === subtab}
                  aria-controls={`files-${subtab}-pane`}
                  tabIndex={filesSubtab === subtab ? 0 : -1}
                  className="files-subtab"
                  onClick={() => dispatch(filesSubtabChanged(subtab))}
                  onKeyDown={(event) => {
                    let next: typeof subtab;
                    if (event.key === "Home") next = "workspace";
                    else if (event.key === "End") next = "built-ins";
                    else if (event.key === "ArrowLeft" || event.key === "ArrowRight")
                      next =
                        subtabs[
                          (index + (event.key === "ArrowRight" ? 1 : subtabs.length - 1)) %
                            subtabs.length
                        ];
                    else return;
                    event.preventDefault();
                    dispatch(filesSubtabChanged(next));
                    document.getElementById(`files-${next}-tab`)?.focus();
                  }}
                >
                  {subtab === "workspace"
                    ? "Workspace"
                    : subtab === "sources"
                      ? "Sources"
                      : "Built-ins"}
                </button>
              ))}
            </div>
            <div
              id="files-workspace-pane"
              role="tabpanel"
              aria-labelledby="files-workspace-tab"
              className="files-pane"
              hidden={filesSubtab !== "workspace"}
              inert={filesSubtab !== "workspace"}
            >
              {hasWorkspace ? (
                <>
                  <div className="section-title-row files-workspace-controls">
                    <div className="task-filter-row">
                      <button
                        className="secondary-button compact-button icon-button"
                        title="Refresh Workspace files"
                        aria-label="Refresh Workspace files"
                        aria-busy={filesRefreshing}
                        disabled={filesRefreshing || loadingDirectories.length > 0}
                        onClick={() => void dispatch(refreshWorkspaceFiles())}
                      >
                        <svg viewBox="0 0 16 16" aria-hidden="true">
                          <path
                            d="M12.6 6A4.8 4.8 0 1 0 12.5 10M12.6 2.8V6H9.4"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.4"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      </button>
                      {isFileSearchVisible ? (
                        <>
                          <input
                            ref={fileSearchInputRef}
                            className="sidebar-search-input"
                            value={fileSearchQuery}
                            onChange={(event) => setFileSearchQuery(event.target.value)}
                            placeholder="Search workspace filenames"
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
                    </div>
                  </div>
                  {isFileSearchVisible && fileSearchQuery.trim() ? (
                    <FileSearchResults
                      query={fileSearchQuery}
                      results={fileSearchResults}
                      isSearching={isSearchingFiles}
                      onOpenFile={(path) => void handleOpenProjectFile(path)}
                      fileContextMenuHandlers={fileContextMenuHandlers!}
                    />
                  ) : (
                    <ProjectTreePanel
                      treeRef={projectTreeRef}
                      data={projectTreeData}
                      rootPath={workspaceRoot!}
                      expandedPaths={expandedPaths}
                      loadingDirectories={loadingDirectories}
                      onToggleDirectory={handleToggleProjectDirectory}
                      onOpenFile={handleOpenProjectFile}
                      onOpenWithSystemApp={handleOpenWithSystemApp}
                      onCreateDirectory={handleCreateDirectory}
                      onCreateMarkdownFile={handleCreateMarkdownFile}
                      onCreateTextFile={handleCreateTextFile}
                      onDeleteEntry={handleDeleteEntry}
                      projectSelectedPath={treeSelection}
                      revealRevision={browserRevealRevision}
                    />
                  )}
                </>
              ) : (
                <EmptyState
                  title="Workspace unavailable"
                  body="The app resolves the Pivan workspace root automatically from its runtime location. If discovery fails, verify it is running from inside the Pivan workspace checkout."
                />
              )}
            </div>
            <div
              id="files-sources-pane"
              role="tabpanel"
              aria-labelledby="files-sources-tab"
              className="files-pane"
              hidden={filesSubtab !== "sources"}
              inert={filesSubtab !== "sources"}
            >
              <SourcesTreePanel />
            </div>
            <div
              id="files-built-ins-pane"
              role="tabpanel"
              aria-labelledby="files-built-ins-tab"
              className="files-pane"
              hidden={filesSubtab !== "built-ins"}
              inert={filesSubtab !== "built-ins"}
            >
              <BuiltInsPanel visible={sidebarView === "project" && filesSubtab === "built-ins"} />
            </div>
            <StorageUsageFooter />
          </section>
          {sidebarView === "project" ? null : sidebarView === "tasks" && hasWorkspace ? (
            <section className="task-surface">
              <div className="section-title-row">
                <div className="section-title no-margin">Epics</div>
                <div className="task-filter-row">
                  <button
                    className={
                      hideDone
                        ? "secondary-button compact-button icon-button active-toggle"
                        : "secondary-button compact-button icon-button"
                    }
                    onClick={() => dispatch(hideDoneToggled())}
                    title={hideDone ? "Show completed epics" : "Hide completed epics"}
                    aria-label={hideDone ? "Show completed epics" : "Hide completed epics"}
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
                onToggleEpic={(epicId) => dispatch(epicSelected(epicId))}
                onOpenFile={async (path, source) => {
                  await dispatch(openFile({ path, source }));
                }}
              />
              <EpicTaskGroup
                title="Initiatives"
                epics={groupedEpics.activeInitiatives}
                selectedEpicId={selectedEpicId}
                onToggleEpic={(epicId) => dispatch(epicSelected(epicId))}
                onOpenFile={async (path, source) => {
                  await dispatch(openFile({ path, source }));
                }}
              />
              <EpicTaskGroup
                title="Completed initiatives"
                epics={groupedEpics.completedInitiatives}
                selectedEpicId={selectedEpicId}
                onToggleEpic={(epicId) => dispatch(epicSelected(epicId))}
                onOpenFile={async (path, source) => {
                  await dispatch(openFile({ path, source }));
                }}
              />
            </section>
          ) : sidebarView === "diff" ? (
            <section className="task-surface">
              <div className="section-title-row">
                <div className="section-title no-margin">Diff</div>
                <div className="task-filter-row diff-header-actions">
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
                  body="No modified, staged, or untracked files were found in the harness workspace, canonical repositories, or task worktrees."
                />
              ) : (
                <div className="diff-file-groups">
                  {isLoadingAllReposGitStatus ? (
                    <div className="muted-note">Refreshing repo diffs…</div>
                  ) : null}
                  {repoGroups.map(({ repoStatus, isExpanded }) => (
                    <DiffRepoGroup
                      key={repoStatus.repoRoot}
                      groupRef={(node) => {
                        if (node) repoNodes.current.set(repoStatus.repoRoot, node);
                        else repoNodes.current.delete(repoStatus.repoRoot);
                      }}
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
                      fileContextMenuHandlers={
                        fileContextMenuHandlers
                          ? { ...fileContextMenuHandlers, onOpenInPivan: handleOpenProjectFile }
                          : undefined
                      }
                    />
                  ))}
                </div>
              )}
            </section>
          ) : sidebarView === "pi-sessions" ? (
            <PiSessionsSidebarPane />
          ) : (
            <EmptyState
              title="Epics browser unavailable"
              body="The app needs to be running from inside the Pivan workspace checkout so it can resolve the workspace root and discover epics automatically."
            />
          )}
        </div>
      </div>
    </aside>
  );
}
