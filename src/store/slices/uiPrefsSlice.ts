import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { SidebarView } from "../../types";

export type CockpitRailPanel = "checklist" | "trace" | "diff" | "review";

export interface UiPrefsState {
  sidebarView: SidebarView;
  sidebarWidth: number;
  terminalHeight: number;
  hideDone: boolean;
  isCockpitRailExpanded: boolean;
  activeCockpitRailPanel: CockpitRailPanel;
  sidebarHidden: boolean;
  cockpitRailWidth: number;
  /** T057 — cockpit visibility is purely user-driven boolean, persisted across sessions */
  cockpitVisible: boolean;
  autoCommitEnabled: boolean;
  workspaceError: string | null;
}

function loadPref<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    return JSON.parse(raw) as T;
  } catch { return fallback; }
}

const initialState: UiPrefsState = {
  sidebarView: loadPref<SidebarView>("repohub-gui.sidebar-view", "tasks"),
  sidebarWidth: loadPref<number>("repohub-gui.sidebar-width", 310),
  terminalHeight: loadPref<number>("repohub-gui.terminal-height", 260),
  hideDone: loadPref<boolean>("repohub-gui.hide-done", false),
  isCockpitRailExpanded: true,
  activeCockpitRailPanel: "checklist",
  sidebarHidden: loadPref<boolean>("repohub-gui.sidebar-hidden", false),
  cockpitRailWidth: loadPref<number>("repohub-gui.cockpit-rail-width", 280),
  cockpitVisible: loadPref<boolean>("repohub-gui.cockpit-visible", false),
  autoCommitEnabled: false,
  workspaceError: null,
};

export const uiPrefsSlice = createSlice({
  name: "uiPrefs",
  initialState,
  reducers: {
    sidebarViewChanged(state, action: PayloadAction<SidebarView>) {
      state.sidebarView = action.payload;
      localStorage.setItem("repohub-gui.sidebar-view", JSON.stringify(action.payload));
    },
    sidebarWidthChanged(state, action: PayloadAction<number>) {
      state.sidebarWidth = action.payload;
      localStorage.setItem("repohub-gui.sidebar-width", JSON.stringify(action.payload));
    },
    terminalHeightChanged(state, action: PayloadAction<number>) {
      state.terminalHeight = action.payload;
      localStorage.setItem("repohub-gui.terminal-height", JSON.stringify(action.payload));
    },
    hideDoneToggled(state) {
      state.hideDone = !state.hideDone;
      localStorage.setItem("repohub-gui.hide-done", JSON.stringify(state.hideDone));
    },
    cockpitRailExpandedSet(state, action: PayloadAction<boolean>) {
      state.isCockpitRailExpanded = action.payload;
    },
    cockpitRailPanelSet(state, action: PayloadAction<CockpitRailPanel>) {
      state.activeCockpitRailPanel = action.payload;
    },
    sidebarHiddenSet(state, action: PayloadAction<boolean>) {
      state.sidebarHidden = action.payload;
      localStorage.setItem("repohub-gui.sidebar-hidden", JSON.stringify(action.payload));
    },
    cockpitRailWidthChanged(state, action: PayloadAction<number>) {
      state.cockpitRailWidth = action.payload;
      localStorage.setItem("repohub-gui.cockpit-rail-width", JSON.stringify(action.payload));
    },
    /** T057 — user clicks cockpit button to open it (visibility only; content is session-derived) */
    cockpitShown(state) {
      state.cockpitVisible = true;
      localStorage.setItem("repohub-gui.cockpit-visible", JSON.stringify(true));
    },
    /** T057 — user clicks cockpit button to close it */
    cockpitHidden(state) {
      state.cockpitVisible = false;
      localStorage.setItem("repohub-gui.cockpit-visible", JSON.stringify(false));
    },
    autoCommitSet(state, action: PayloadAction<boolean>) {
      state.autoCommitEnabled = action.payload;
    },
    workspaceErrorSet(state, action: PayloadAction<string | null>) {
      state.workspaceError = action.payload;
    },
  },
  extraReducers: (builder) => {
    builder.addCase("selection/taskOpened", (state) => {
      state.sidebarView = "tasks";
    });
  },
});

export const {
  sidebarViewChanged, sidebarWidthChanged, terminalHeightChanged,
  hideDoneToggled, cockpitRailExpandedSet, cockpitRailPanelSet,
  sidebarHiddenSet, cockpitRailWidthChanged,
  cockpitShown, cockpitHidden,
  autoCommitSet, workspaceErrorSet,
} = uiPrefsSlice.actions;
