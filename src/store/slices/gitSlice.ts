import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { GitRepoStatus } from "../../types";

// ---------------------------------------------------------------------------
// Git slice — audit §7.2 fix: statusLoaded applies "previously selected file
// gone → fall back to first" as a pure reducer rule, testable without IO.
// ---------------------------------------------------------------------------

export interface GitState {
  gitStatus: GitRepoStatus | null;
  selectedDiffPath: string | null;
  diffOriginalContent: string | null;
  diffModifiedContent: string | null;
  isLoadingGitStatus: boolean;
  isLoadingDiff: boolean;
  diffNotice: string | null;
}

const initialState: GitState = {
  gitStatus: null,
  selectedDiffPath: null,
  diffOriginalContent: null,
  diffModifiedContent: null,
  isLoadingGitStatus: false,
  isLoadingDiff: false,
  diffNotice: null,
};

export const gitSlice = createSlice({
  name: "git",
  initialState,
  reducers: {
    /** Git status load started. */
    gitLoadStarted(state) {
      state.isLoadingGitStatus = true;
    },

    /** Git status loaded. Applies fallback: if previously selected file is gone, pick first. */
    gitStatusLoaded(state, action: PayloadAction<GitRepoStatus | null>) {
      const nextStatus = action.payload;
      state.gitStatus = nextStatus;
      state.isLoadingGitStatus = false;
      // Audit §7.2 fix: pure fallback policy
      if (state.selectedDiffPath && nextStatus) {
        const stillValid = nextStatus.files.some((f) => f.path === state.selectedDiffPath);
        if (!stillValid) {
          state.selectedDiffPath = nextStatus.files[0]?.path ?? null;
        }
      } else if (!state.selectedDiffPath && nextStatus) {
        state.selectedDiffPath = nextStatus.files[0]?.path ?? null;
      }
    },

    /** Git status load failed. */
    gitStatusLoadFailed(state) {
      state.isLoadingGitStatus = false;
    },

    /** Diff load started for a path. */
    gitDiffLoadStarted(state, action: PayloadAction<string>) {
      state.isLoadingDiff = true;
      state.selectedDiffPath = action.payload;
      state.diffNotice = null;
    },

    /** Diff loaded successfully. */
    gitDiffLoaded(state, action: PayloadAction<{ path: string; original: string | null; modified: string | null }>) {
      state.isLoadingDiff = false;
      state.diffOriginalContent = action.payload.original;
      state.diffModifiedContent = action.payload.modified;
    },

    /** Diff load failed. */
    gitDiffLoadFailed(state, action: PayloadAction<string | null>) {
      state.isLoadingDiff = false;
      state.diffNotice = action.payload;
    },

    /** User explicitly selected a different diff path. */
    gitDiffPathSelected(state, action: PayloadAction<string | null>) {
      state.selectedDiffPath = action.payload;
      state.diffOriginalContent = null;
      state.diffModifiedContent = null;
      state.diffNotice = null;
    },

    /** Set diff notice manually. */
    gitDiffNoticeSet(state, action: PayloadAction<string | null>) {
      state.diffNotice = action.payload;
    },
  },
});

export const {
  gitLoadStarted, gitStatusLoaded, gitStatusLoadFailed,
  gitDiffLoadStarted, gitDiffLoaded, gitDiffLoadFailed,
  gitDiffPathSelected, gitDiffNoticeSet,
} = gitSlice.actions;
