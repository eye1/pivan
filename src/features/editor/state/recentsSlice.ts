import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { RecentFilePosition as ViewPosition } from "../../../shared/editorTabs";
import { tabEditorSnapshotCaptured } from "./tabsSlice";
export type { RecentFilePosition as ViewPosition } from "../../../shared/editorTabs";

export interface RecentsEntry {
  path: string;
  source: "project" | "task-artifact";
  position: ViewPosition | null;
}

interface RecentsState {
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
    recoveryIntentApplied(state, action: PayloadAction<RecentsEntry[]>) {
      state.entries = action.payload.slice(0, MAX_ENTRIES);
    },
    fileOpened(
      state,
      action: PayloadAction<{ path: string; source: "project" | "task-artifact" }>,
    ) {
      const { path, source } = action.payload;
      const position = state.entries.find((entry) => entry.path === path)?.position ?? null;
      state.entries = state.entries.filter((e) => e.path !== path);
      state.entries.unshift({ path, source, position });
      if (state.entries.length > MAX_ENTRIES) {
        state.entries = state.entries.slice(0, MAX_ENTRIES);
      }
    },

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
