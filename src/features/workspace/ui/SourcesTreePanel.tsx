import { memo, useEffect, useMemo, useRef } from "react";
import { nanoid } from "@reduxjs/toolkit";
import type { TreeApi } from "react-arborist";
import type { ProjectTreeNode } from "../../../types";
import { buildProjectTree } from "../model/project-tree";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import { sourceBrowserSlice } from "../state/sourceBrowserSlice";
import {
  createEntryRequestSet,
  deleteEntryRequestSet,
  removeWorktreeRequestSet,
} from "../state/modalSlice";
import {
  SOURCES_ROOT,
  initializeSourcesVisit,
  refreshSources,
  toggleSourceDirectory,
} from "../state/sourceBrowserThunks";
import { openFile, openFileWithSystemApp, refreshActiveTab } from "../../editor/commands";
import { ProjectTreePanel } from "./ProjectTreePanel";
import { checkoutForPath } from "../domain/sourceCapabilities";

function SourcesTreePanelComponent() {
  const dispatch = useAppDispatch();
  const source = useAppSelector((s) => s.sourceBrowser);
  const revealRevision = useAppSelector((s) => s.uiPrefs.fileBrowserRevealRevision);
  const needsInitialVisit = useAppSelector(
    (s) =>
      !s.sourceBrowser.initialVisitStarted &&
      s.uiPrefs.sidebarView === "project" &&
      s.uiPrefs.filesSubtab === "sources" &&
      !s.uiPrefs.sidebarHidden,
  );
  // Both panes stay mounted while hidden: mount alone is not a browsing gesture.
  useEffect(() => {
    if (needsInitialVisit && source.workspaceRoot) void dispatch(initializeSourcesVisit());
  }, [dispatch, needsInitialVisit, source.workspaceRoot]);
  const treeRef = useRef<TreeApi<ProjectTreeNode> | null>(null);
  const data = useMemo(() => {
    const groups = [...new Set(source.catalog.map((c) => c.repository))].sort();
    const directory = (
      path: string,
      name: string,
      children: ProjectTreeNode[],
    ): ProjectTreeNode => ({ id: path, path, name, isDirectory: true, isFile: false, children });
    return [
      directory(
        SOURCES_ROOT,
        "Sources",
        groups.map((repository) =>
          directory(
            `pivan:repository:${repository}`,
            repository,
            source.catalog
              .filter((c) => c.repository === repository)
              .map((c) =>
                directory(
                  c.path,
                  c.kind === "primary" ? "Primary clone" : `Worktree · ${c.name}`,
                  buildProjectTree(source.entries[c.path] ?? [], source.entries),
                ),
              ),
          ),
        ),
      ),
    ];
  }, [source.catalog, source.entries]);
  const checkoutFor = (path: string) => checkoutForPath(source.catalog, path)?.path;
  const create = (parentPath: string, kind: "directory" | "md" | "txt") => {
    const sourceCheckout = checkoutFor(parentPath);
    if (sourceCheckout)
      dispatch(createEntryRequestSet({ parentPath, kind, value: "", sourceCheckout }));
  };
  return (
    <div className="sources-tree-section">
      <div className="section-title-row">
        <button
          className="secondary-button compact-button icon-button"
          title="On demand · no background scans"
          aria-label="Refresh Sources"
          onClick={() => {
            void dispatch(refreshSources());
            void dispatch(refreshActiveTab());
          }}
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
      </div>
      {Object.entries(source.errors).map(([path, error]) => (
        <div role="alert" key={path} title={path}>
          {error}
        </div>
      ))}
      <ProjectTreePanel
        treeRef={treeRef}
        data={data}
        rootPath={SOURCES_ROOT}
        expandedPaths={source.expanded}
        loadingDirectories={Object.keys(source.requests)}
        projectSelectedPath={source.selected}
        revealRevision={revealRevision}
        protectedPaths={source.catalog.map((c) => c.path)}
        worktreePaths={source.catalog.filter((c) => c.kind === "worktree").map((c) => c.path)}
        onRemoveWorktree={(path) => {
          const checkout = source.catalog.find((c) => c.path === path && c.kind === "worktree");
          if (checkout && source.workspaceRoot)
            dispatch(
              removeWorktreeRequestSet({
                id: nanoid(),
                workspace: source.workspaceRoot,
                checkout,
                generation: source.generation,
                operation: "idle",
                result: null,
                error: null,
              }),
            );
        }}
        contextMenuDisabledPaths={[
          SOURCES_ROOT,
          ...source.catalog.map((c) => `pivan:repository:${c.repository}`),
        ]}
        onToggleDirectory={async (path, open) => {
          await dispatch(toggleSourceDirectory({ path, open }));
        }}
        onOpenFile={async (path) => {
          const sourceCheckout = checkoutFor(path);
          if (!sourceCheckout) return;
          dispatch(sourceBrowserSlice.actions.selectionChanged(path));
          await dispatch(openFile({ path, source: "project", sourceCheckout }));
        }}
        onOpenWithSystemApp={async (path) => {
          const sourceCheckout = checkoutFor(path);
          if (sourceCheckout) await dispatch(openFileWithSystemApp({ path, sourceCheckout }));
        }}
        onCreateDirectory={(path) => create(path, "directory")}
        onCreateMarkdownFile={(path) => create(path, "md")}
        onCreateTextFile={(path) => create(path, "txt")}
        onDeleteEntry={(parentPath, targetPath, kind) => {
          const sourceCheckout = checkoutFor(targetPath);
          if (sourceCheckout && targetPath !== sourceCheckout)
            dispatch(deleteEntryRequestSet({ parentPath, targetPath, kind, sourceCheckout }));
        }}
      />
    </div>
  );
}

// Unrelated Sidebar/session renders must not recreate tree props and remount rows.
// The sourceBrowser subscription still delivers browsing, refresh and request changes.
export const SourcesTreePanel = memo(SourcesTreePanelComponent);
SourcesTreePanel.displayName = "SourcesTreePanel";
