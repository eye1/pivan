import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { RecentFilePosition as ViewPosition } from "../../../shared/editorTabs";
import { tabEditorSnapshotCaptured } from "./tabsSlice";
export type { RecentFilePosition as ViewPosition } from "../../../shared/editorTabs";

/**
 * Recents slice — MRU-ordered file navigation list.
 *
 * Stores paths the user has opened (from file browser or task panel).
 * Bounded to MAX_ENTRIES (20). Push-to-front on open, dedup.
 * Each entry carries an optional view position for cursor/scroll restore.
 */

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

function savePosition(state: RecentsState, payload: { path: string; position: ViewPosition }) {
  const entry = state.entries.find((item) => item.path === payload.path);
  if (!entry) return;
  const { position } = payload;
  if (
    entry.position?.scrollTop === position.scrollTop &&
    entry.position.cursorLine === position.cursorLine &&
    entry.position.cursorColumn === position.cursorColumn
  )
    return;
  entry.position = position;
}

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
      const position = state.entries.find((entry) => entry.path === path)?.position ?? null;
      // Reopening consumes the retained position; moving the MRU must not erase it.
      state.entries = state.entries.filter((e) => e.path !== path);
      state.entries.unshift({ path, source, position });
      // Trim to max
      if (state.entries.length > MAX_ENTRIES) {
        state.entries = state.entries.slice(0, MAX_ENTRIES);
      }
    },

    /** Save view position for a file in recents. No-op if path not in recents. */
    positionSaved(state, action: PayloadAction<{ path: string; position: ViewPosition }>) {
      savePosition(state, action.payload);
    },
  },
  extraReducers: (builder) => {
    builder.addCase(tabEditorSnapshotCaptured, (state, action) => {
      if (action.payload.recentPosition) savePosition(state, action.payload.recentPosition);
    });
  },
});

export const { fileOpened } = recentsSlice.actions;
