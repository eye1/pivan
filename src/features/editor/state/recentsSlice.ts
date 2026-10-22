import { createSlice, type PayloadAction } from "@reduxjs/toolkit";

/**
 * Recents slice — MRU-ordered file navigation list.
 *
 * Stores paths the user has opened (from file browser or task panel).
 * Bounded to MAX_ENTRIES (20). Push-to-front on open, dedup.
 * Each entry carries an optional view position for cursor/scroll restore.
 */

export interface ViewPosition {
  scrollTop: number;
  cursorLine: number;
  cursorColumn: number;
}

export interface RecentsEntry {
  path: string;
  /** Source for re-opening: "project" → project-file, "task-artifact" → task-artifact */
  source: "project" | "task-artifact";
  position: ViewPosition | null;
}

/** @public */
export interface RecentsState {
  entries: RecentsEntry[];
}

const MAX_ENTRIES = 20;

const initialState: RecentsState = {
  entries: [],
};

export const recentsSlice = createSlice({
  name: "recents",
  initialState,
  reducers: {
    /** Native-validated bounded metadata only; does not open or authorize a file. */
    recoveryIntentApplied(state, action: PayloadAction<RecentsEntry[]>) {
      state.entries = action.payload.slice(0, MAX_ENTRIES);
    },
    /** Record a file as opened — moves to front, deduplicates, trims to MAX_ENTRIES. */
    fileOpened(
      state,
      action: PayloadAction<{ path: string; source: "project" | "task-artifact" }>,
    ) {
      const { path, source } = action.payload;
      // Remove existing entry for this path (dedup)
      state.entries = state.entries.filter((e) => e.path !== path);
      // Push to front with no position yet
      state.entries.unshift({ path, source, position: null });
      // Trim to max
      if (state.entries.length > MAX_ENTRIES) {
        state.entries = state.entries.slice(0, MAX_ENTRIES);
      }
    },

    /** Save view position for a file in recents. No-op if path not in recents. */
    positionSaved(state, action: PayloadAction<{ path: string; position: ViewPosition }>) {
      const entry = state.entries.find((e) => e.path === action.payload.path);
      if (entry) {
        entry.position = action.payload.position;
      }
    },
  },
});

export const { fileOpened } = recentsSlice.actions;
