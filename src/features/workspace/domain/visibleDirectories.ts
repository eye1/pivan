import { WORKSPACE_SCRATCH_DIR } from "../../../shared/workspaceScratch";
export interface DirectoryVisibilityState {
  workspace: { summary: { root: string } | null; expandedPaths: string[] };
  uiPrefs?: { sidebarView?: string; filesSubtab?: string; sidebarHidden?: boolean };
}

export function visibleWorkspaceDirectories(state: DirectoryVisibilityState): string[] {
  const root = state.workspace.summary?.root;
  if (!root) return [];
  const expanded = new Set(state.workspace.expandedPaths);
  return [...expanded]
    .filter((path) => {
      if (path === root || !path.startsWith(`${root}/`)) return false;
      let parent = path.slice(0, path.lastIndexOf("/"));
      while (parent !== root) {
        if (!expanded.has(parent)) return false;
        parent = parent.slice(0, parent.lastIndexOf("/"));
      }
      return true;
    })
    .sort();
}

export function isWorkspaceBrowserVisible(state: DirectoryVisibilityState): boolean {
  return (
    state.uiPrefs?.sidebarView === "project" &&
    state.uiPrefs.filesSubtab === "workspace" &&
    !state.uiPrefs.sidebarHidden
  );
}

export function visibleScratchDirectories(state: DirectoryVisibilityState): string[] {
  if (!isWorkspaceBrowserVisible(state)) return [];
  const scratch = `${state.workspace.summary?.root}/${WORKSPACE_SCRATCH_DIR}`;
  return visibleWorkspaceDirectories(state).filter(
    (path) => path === scratch || path.startsWith(`${scratch}/`),
  );
}

export function isScratchPath(root: string, path: string): boolean {
  return (
    path === `${root}/${WORKSPACE_SCRATCH_DIR}` ||
    path.startsWith(`${root}/${WORKSPACE_SCRATCH_DIR}/`)
  );
}
