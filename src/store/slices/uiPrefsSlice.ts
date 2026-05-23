import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { SidebarView } from "../../types";

export type CockpitRailPanel = "checklist" | "trace" | "diff" | "review";

export interface Notification {
  id: string;
  type: "warning" | "error";
  message: string;
}

/** @public */
export interface UiPrefsState {
  sidebarView: SidebarView;
  sidebarWidth: number;
  piPanelHeight: number;
  hideDone: boolean;
  isCockpitRailExpanded: boolean;
  activeCockpitRailPanel: CockpitRailPanel;
  sidebarHidden: boolean;
  cockpitRailWidth: number;
  /** T057 — cockpit visibility is purely user-driven boolean, persisted across sessions */
  cockpitVisible: boolean;
  /** T083 — recents picker modal visibility; purely user-driven */
  recentsPickerVisible: boolean;
  autoCommitEnabled: boolean;
  /** T084 — auto-open cockpit on Pi RPC task activation (user preference). */
  autoOpenCockpit: boolean;
  /** T084 — persistent notifications (not auto-cleared by thunks). */
  notifications: Notification[];
  workspaceError: string | null;
}

function loadPref<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function persistPref<T>(key: string, value: T) {
  localStorage.setItem(key, JSON.stringify(value));
}

const initialState: UiPrefsState = {
  sidebarView: "tasks" as SidebarView, // default to Tasks tab on restart
  sidebarWidth: loadPref<number>("repohub-gui.sidebar-width", 310),
  piPanelHeight: loadPref<number>("repohub-gui.pi-panel-height", 260),
  hideDone: loadPref<boolean>("repohub-gui.hide-done", false),
  isCockpitRailExpanded: true,
  activeCockpitRailPanel: "checklist",
  sidebarHidden: loadPref<boolean>("repohub-gui.sidebar-hidden", false),
  cockpitRailWidth: loadPref<number>("repohub-gui.cockpit-rail-width", 280),
  cockpitVisible: false, // not persisted — ephemeral UI state
  recentsPickerVisible: false, // not persisted — ephemeral UI state
  autoCommitEnabled: loadPref<boolean>("repohub-gui.auto-commit-enabled", false),
  autoOpenCockpit: true,
  notifications: [],
  workspaceError: null,
};

export const uiPrefsSlice = createSlice({
  name: "uiPrefs",
  initialState,
  reducers: {
    sidebarViewChanged(state, action: PayloadAction<SidebarView>) {
      state.sidebarView = action.payload;
    },
    sidebarWidthChanged(state, action: PayloadAction<number>) {
      state.sidebarWidth = action.payload;
      persistPref("repohub-gui.sidebar-width", action.payload);
    },
    piPanelHeightChanged(state, action: PayloadAction<number>) {
      state.piPanelHeight = action.payload;
      persistPref("repohub-gui.pi-panel-height", action.payload);
    },
    hideDoneToggled(state) {
      state.hideDone = !state.hideDone;
      persistPref("repohub-gui.hide-done", state.hideDone);
    },
    cockpitRailExpandedSet(state, action: PayloadAction<boolean>) {
      state.isCockpitRailExpanded = action.payload;
    },
    cockpitRailPanelSet(state, action: PayloadAction<CockpitRailPanel>) {
      state.activeCockpitRailPanel = action.payload;
    },
    sidebarHiddenSet(state, action: PayloadAction<boolean>) {
      state.sidebarHidden = action.payload;
      persistPref("repohub-gui.sidebar-hidden", action.payload);
    },
    cockpitRailWidthChanged(state, action: PayloadAction<number>) {
      state.cockpitRailWidth = action.payload;
      persistPref("repohub-gui.cockpit-rail-width", action.payload);
    },
    /** T057 — user clicks cockpit button to open it (visibility only; content is session-derived) */
    cockpitShown(state) {
      state.cockpitVisible = true;
    },
    /** T057 — user clicks cockpit button to close it */
    cockpitHidden(state) {
      state.cockpitVisible = false;
    },
    /** T083 — user opens recents picker via Cmd+E */
    recentsPickerShown(state) {
      state.recentsPickerVisible = true;
    },
    /** T083 — user dismisses recents picker */
    recentsPickerHidden(state) {
      state.recentsPickerVisible = false;
    },
    autoCommitSet(state, action: PayloadAction<boolean>) {
      state.autoCommitEnabled = action.payload;
      persistPref("repohub-gui.auto-commit-enabled", action.payload);
    },
    /** T084 — user toggles auto-open cockpit preference */
    autoOpenCockpitSet(state, action: PayloadAction<boolean>) {
      state.autoOpenCockpit = action.payload;
    },
    /** T084 — push a notification (auto-commit backlog, etc.). Survives until dismissed. */
    notificationPush(state, action: PayloadAction<Notification>) {
      state.notifications.push(action.payload);
    },
    notificationDismiss(state, action: PayloadAction<string>) {
      state.notifications = state.notifications.filter((n) => n.id !== action.payload);
    },
    workspaceErrorSet(state, action: PayloadAction<string | null>) {
      // Skip no-op updates — most calls clear an error that's already null
      if (state.workspaceError === action.payload) return;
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
  sidebarViewChanged,
  sidebarWidthChanged,
  piPanelHeightChanged,
  hideDoneToggled,
  cockpitRailExpandedSet,
  cockpitRailPanelSet,
  sidebarHiddenSet,
  cockpitRailWidthChanged,
  cockpitShown: userCockpitShown,
  cockpitHidden: userCockpitHidden,
  recentsPickerShown: userRecentsPickerShown,
  recentsPickerHidden: userRecentsPickerHidden,
  autoCommitSet,
  autoOpenCockpitSet,
  notificationPush,
  notificationDismiss,
  workspaceErrorSet,
} = uiPrefsSlice.actions;
