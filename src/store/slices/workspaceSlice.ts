import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { WorkspaceSummary as WsSummary, FileTreeEntry } from "../../types";

export interface WorkspaceState {
  summary: WsSummary | null;
  directoryEntries: Record<string, FileTreeEntry[]>;
  expandedPaths: string[];
  loadingDirectories: string[];
  projectSelectedPath: string | null;
}

const initialState: WorkspaceState = {
  summary: null,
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
      state.summary = action.payload;
    },
    summaryRefreshed(state, action: PayloadAction<WsSummary>) {
      state.summary = action.payload;
    },
    directoryLoaded(state, action: PayloadAction<{ path: string; entries: FileTreeEntry[] }>) {
      state.directoryEntries[action.payload.path] = action.payload.entries;
      state.loadingDirectories = state.loadingDirectories.filter((d) => d !== action.payload.path);
    },
    directoryLoadStarted(state, action: PayloadAction<string>) {
      if (!state.loadingDirectories.includes(action.payload)) {
        state.loadingDirectories.push(action.payload);
      }
    },
    directoryToggled(state, action: PayloadAction<string>) {
      const idx = state.expandedPaths.indexOf(action.payload);
      if (idx >= 0) {
        state.expandedPaths.splice(idx, 1);
      } else {
        state.expandedPaths.push(action.payload);
      }
    },
    expandedPathsSet(state, action: PayloadAction<string[]>) {
      state.expandedPaths = action.payload;
    },
    directoryExpandedStateSynced(
      state,
      action: PayloadAction<{ path: string; isOpen: boolean }>,
    ) {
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
  directoryLoaded,
  directoryLoadStarted,
  directoryToggled,
  expandedPathsSet,
  directoryExpandedStateSynced,
  projectSelectedPathSet,
} = workspaceSlice.actions;
