import { createAsyncThunk } from "@reduxjs/toolkit";
import type { RootState } from "../../../store/store";
import {
  readSourceCatalog,
  readSourceDirectory,
  type SourceCheckout,
} from "../../../services/sourceBrowser";
import { readWorkspaceDirectory } from "../../../services/workspace";
import { listAllGitChanges } from "../../../services/git";
import {
  fileBrowserRevealRequested,
  fileBrowserDirectoryRevealed,
} from "../../../store/slices/uiPrefsSlice";
import { buildAncestorPaths } from "../model/project-tree";
import {
  directoryLoaded,
  expandedPathsSet,
  projectSelectedPathSet,
  browserRootExpansionChanged,
} from "./workspaceSlice";
import { sourceBrowserSlice } from "./sourceBrowserSlice";
import { SOURCES_ROOT } from "../domain/sourceCapabilities";

/** Explicit gesture only. Validate before publishing visible selection; no editor/task/session effects. */
export const revealDirectoryInFileBrowser = createAsyncThunk<
  void,
  { workspaceRoot: string; path: string; source?: SourceCheckout; branch?: string | null },
  { state: RootState }
>(
  "workspace/revealDirectoryInFileBrowser",
  async ({ workspaceRoot, path, source, branch }, { dispatch, getState, requestId, signal }) => {
    const before = getState();
    if (before.workspace.summary?.root !== workspaceRoot)
      throw new Error("Workspace changed; reveal cancelled.");
    const sourceGeneration = before.sourceBrowser.generation;
    dispatch(fileBrowserRevealRequested());
    const intent = getState().uiPrefs.fileBrowserIntentGeneration;
    const current = () =>
      !signal.aborted &&
      getState().workspace.summary?.root === workspaceRoot &&
      getState().sourceBrowser.generation === sourceGeneration &&
      getState().uiPrefs.fileBrowserIntentGeneration === intent &&
      getState().sourceBrowser.expanded === before.sourceBrowser.expanded &&
      getState().sourceBrowser.selected === before.sourceBrowser.selected &&
      getState().workspace.expandedPaths === before.workspace.expandedPaths &&
      getState().workspace.projectSelectedPath === before.workspace.projectSelectedPath &&
      getState().workspace.browserRootExpanded === before.workspace.browserRootExpanded;
    const requireCurrent = () => {
      if (!current()) throw new Error("Browsing intent changed; reveal cancelled.");
    };
    if (source) {
      if (source.path !== path)
        throw new Error("Only exact source checkout directories can be revealed.");
      const catalog = await readSourceCatalog();
      requireCurrent();
      const matches = catalog.filter((entry) => entry.path === path);
      if (
        !matches.length ||
        matches.some(
          (entry) =>
            entry.repository !== source.repository ||
            entry.kind !== source.kind ||
            entry.name !== source.name,
        )
      )
        throw new Error("Source checkout no longer admitted or association uncertain.");
      if (source.kind === "worktree") {
        const statuses = await listAllGitChanges(true);
        requireCurrent();
        const roots = statuses.filter((status) => status.repoRoot === path);
        if (
          !branch ||
          !roots.length ||
          roots.some(
            (status) =>
              status.repoName !== source.repository ||
              status.branch !== branch ||
              status.rootKind !== "feature-worktree",
          )
        )
          throw new Error("Task worktree branch or repository association changed.");
      }
      const entries = await readSourceDirectory(path, path);
      requireCurrent();
      const actions = sourceBrowserSlice.actions;
      // Use the existing fact owner and its request guards, not a parallel catalog/listing cache.
      dispatch(actions.requestStarted({ path: SOURCES_ROOT, id: requestId }));
      dispatch(
        actions.requestSettled({
          path: SOURCES_ROOT,
          id: requestId,
          generation: sourceGeneration,
          catalog,
        }),
      );
      dispatch(actions.requestStarted({ path, id: requestId }));
      dispatch(
        actions.requestSettled({ path, id: requestId, generation: sourceGeneration, entries }),
      );
      dispatch(actions.initialVisitStarted());
      for (const ancestor of [SOURCES_ROOT, `pivan:repository:${source.repository}`, path])
        dispatch(actions.expansionChanged({ path: ancestor, open: true }));
      dispatch(actions.selectionChanged(path));
      dispatch(fileBrowserDirectoryRevealed("sources"));
    } else {
      const root = workspaceRoot.replace(/\/$/, "");
      if (
        !path.startsWith(`${root}/`) ||
        path
          .slice(root.length + 1)
          .split("/")
          .some((part) => !part || part === "." || part === "..")
      )
        throw new Error("Directory is outside the selected workspace.");
      const ancestors = buildAncestorPaths(root, path);
      const listings = [];
      for (const ancestor of ancestors) {
        const entries = await readWorkspaceDirectory(ancestor);
        requireCurrent();
        listings.push({ path: ancestor, entries });
      }
      // A directory read alone cannot make a symlink alias a visible Workspace tree target.
      for (let index = 1; index < listings.length; index++) {
        if (
          !listings[index - 1].entries.some(
            (entry) => entry.path === ancestors[index] && entry.isDirectory,
          )
        )
          throw new Error("Directory is missing or not a browsable Workspace directory.");
      }
      for (const listing of listings) dispatch(directoryLoaded(listing));
      dispatch(
        expandedPathsSet([
          ...new Set([...getState().workspace.expandedPaths, ...ancestors.slice(1)]),
        ]),
      );
      dispatch(browserRootExpansionChanged(true));
      dispatch(projectSelectedPathSet(path));
      dispatch(fileBrowserDirectoryRevealed("workspace"));
    }
  },
);
