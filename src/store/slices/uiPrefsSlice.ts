import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { SidebarView } from "../../types";

export type CockpitRailPanel = "general" | "checklist" | "trace" | "plan" | "diff" | "review";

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
  /** T135 — AI message picker modal visibility; purely user-driven */
  aiMessagesPickerVisible: boolean;
  /** T136 v2 — repeated AI picker shortcut toggles thinking entries while picker is open */
  aiMessagesPickerIncludeThinking: boolean;
  autoCommitEnabled: boolean;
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
  activeCockpitRailPanel: "general",
  sidebarHidden: loadPref<boolean>("repohub-gui.sidebar-hidden", false),
  cockpitRailWidth: loadPref<number>("repohub-gui.cockpit-rail-width", 280),
  cockpitVisible: true, // not persisted — default editor surface is the cockpit
  recentsPickerVisible: false, // not persisted — ephemeral UI state
  aiMessagesPickerVisible: false, // not persisted — ephemeral UI state
  aiMessagesPickerIncludeThinking: false, // not persisted — assistant-only by default
  autoCommitEnabled: loadPref<boolean>("repohub-gui.auto-commit-enabled", false),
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
    /** T135 — user opens AI messages picker via shortcut/button */
    aiMessagesPickerShown(state) {
      state.aiMessagesPickerVisible = true;
      state.aiMessagesPickerIncludeThinking = false;
    },
    /** T135 — user dismisses AI messages picker */
    aiMessagesPickerHidden(state) {
      state.aiMessagesPickerVisible = false;
    },
    /** T136 v2 — user repeats Cmd+Shift+E while picker is open */
    aiMessagesPickerThinkingToggled(state) {
      state.aiMessagesPickerIncludeThinking = !state.aiMessagesPickerIncludeThinking;
    },
    autoCommitSet(state, action: PayloadAction<boolean>) {
      state.autoCommitEnabled = action.payload;
      persistPref("repohub-gui.auto-commit-enabled", action.payload);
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
  aiMessagesPickerShown: userAiMessagesPickerShown,
  aiMessagesPickerHidden: userAiMessagesPickerHidden,
  aiMessagesPickerThinkingToggled: userAiMessagesPickerThinkingToggled,
  autoCommitSet,
  notificationPush,
  notificationDismiss,
  workspaceErrorSet,
} = uiPrefsSlice.actions;
