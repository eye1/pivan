import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { WorkspaceSummary as WsSummary, FileTreeEntry } from "../../../types";
import type { StorageUsageSnapshot } from "../../../services/storageUsage";
import {
  assignEpicColours,
  epicColourIdentity,
  type EpicColourAssignments,
} from "../../../shared/epicColours";

/**
 * Cheap equality check for a directory listing.
 * Compares entry count → paths → names → isDirectory flags.
 * Editing a file changes nothing in the listing; only add/delete/rename does.
 */
function areDirectoryEntriesEqual(a: FileTreeEntry[] | undefined, b: FileTreeEntry[]): boolean {
  if (!a) return false;
  if (a.length !== b.length) return false;
  return a.every((ea, i) => {
    const eb = b[i];
    return ea.path === eb.path && ea.name === eb.name && ea.isDirectory === eb.isDirectory;
  });
}

/** @public */
export interface WorkspaceState {
  summary: WsSummary | null;
  storageUsage: { snapshot: StorageUsageSnapshot | null; error: string | null };
  /** App-session presentation assignments; never persisted or reset on summary replacement. */
  epicColourAssignments: EpicColourAssignments;
  directoryEntries: Record<string, FileTreeEntry[]>;
  expandedPaths: string[];
  loadingDirectories: string[];
  projectSelectedPath: string | null;
}

const initialState: WorkspaceState = {
  summary: null,
  storageUsage: { snapshot: null, error: null },
  epicColourAssignments: {},
  directoryEntries: {},
  expandedPaths: [],
  loadingDirectories: [],
  projectSelectedPath: null,
};

export const workspaceSlice = createSlice({
  name: "workspace",
  initialState,
  reducers: {
    workspaceLoaded(state, action: PayloadAction<WsSummary>) {
      if (state.summary?.root !== action.payload.root)
        state.storageUsage = { snapshot: null, error: null };
      state.summary = action.payload;
      state.epicColourAssignments = assignEpicColours(
        state.epicColourAssignments,
        action.payload.epics.map((epic) => epicColourIdentity(action.payload.root, epic.path)),
      );
    },
    summaryRefreshed(state, action: PayloadAction<WsSummary>) {
      if (state.summary?.root !== action.payload.root)
        state.storageUsage = { snapshot: null, error: null };
      state.summary = action.payload;
      state.epicColourAssignments = assignEpicColours(
        state.epicColourAssignments,
        action.payload.epics.map((epic) => epicColourIdentity(action.payload.root, epic.path)),
      );
    },
    storageUsageReceived(
      state,
      action: PayloadAction<{
        root: string;
        snapshot: StorageUsageSnapshot | null;
        error: string | null;
      }>,
    ) {
      const { root, snapshot, error } = action.payload;
      if (root !== state.summary?.root || (snapshot && snapshot.workspaceRoot !== root)) return;
      const prior = state.storageUsage.snapshot;
      if (snapshot && prior && snapshot.generation < prior.generation) return;
      state.storageUsage = { snapshot: snapshot ?? prior, error };
    },
    directoryLoaded(state, action: PayloadAction<{ path: string; entries: FileTreeEntry[] }>) {
      const { path, entries } = action.payload;
      state.loadingDirectories = state.loadingDirectories.filter((d) => d !== path);
      // Skip reference replacement when the listing is structurally identical.
      // A pure file edit does not change the directory listing; only add/delete/rename does.
      if (!areDirectoryEntriesEqual(state.directoryEntries[path], entries)) {
        state.directoryEntries[path] = entries;
      }
    },
    directoryLoadStarted(state, action: PayloadAction<string>) {
      if (!state.loadingDirectories.includes(action.payload)) {
        state.loadingDirectories.push(action.payload);
      }
    },
    expandedPathsSet(state, action: PayloadAction<string[]>) {
      state.expandedPaths = action.payload;
    },
    directoryExpandedStateSynced(state, action: PayloadAction<{ path: string; isOpen: boolean }>) {
      const idx = state.expandedPaths.indexOf(action.payload.path);
      if (action.payload.isOpen && idx < 0) {
        state.expandedPaths.push(action.payload.path);
      } else if (!action.payload.isOpen && idx >= 0) {
        state.expandedPaths.splice(idx, 1);
      }
    },
    projectSelectedPathSet(state, action: PayloadAction<string | null>) {
      state.projectSelectedPath = action.payload;
    },
  },
});

export const {
  workspaceLoaded,
  summaryRefreshed,
  storageUsageReceived,
  directoryLoaded,
  directoryLoadStarted,
  expandedPathsSet,
  directoryExpandedStateSynced,
  projectSelectedPathSet,
} = workspaceSlice.actions;
