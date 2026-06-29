import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { SidebarView } from "../../types";
import type { DefaultPiModel } from "../../lib/defaultPiModel";
import type { DefaultPiThinkingLevel } from "../../lib/defaultPiThinking";

export type CockpitRailPanel =
  | "session"
  | "general"
  | "checklist"
  | "trace"
  | "friction"
  | "plan"
  | "diff"
  | "ai"
  | "details";

type CockpitAiActivityCategory = "assistant" | "thinking" | "tool";
type CockpitAiActivityEnabledCategories = Record<CockpitAiActivityCategory, boolean>;

const DEFAULT_COCKPIT_AI_ACTIVITY_CATEGORIES: CockpitAiActivityEnabledCategories = {
  assistant: true,
  thinking: false,
  tool: false,
};

export interface Notification {
  id: string;
  type: "info" | "warning" | "error";
  message: string;
  autoDismissMs?: number;
}

/** @public */
export interface UiPrefsState {
  sidebarView: SidebarView;
  sidebarWidth: number;
  hideDone: boolean;
  activeCockpitRailPanel: CockpitRailPanel;
  sidebarHidden: boolean;
  /** T300 — GUI-local default model for fresh Pi sessions; null means use Pi default */
  defaultPiModel: DefaultPiModel | null;
  /** T340 — GUI-local default thinking level for fresh Pi sessions; null means use Pi default */
  defaultPiThinkingLevel: DefaultPiThinkingLevel;
  /** T414 — opt-in experimental Pi Hypa runtime compression for new GUI-launched Pi sessions */
  piHypaRuntimeCompressionEnabled: boolean;
  /** T057 — cockpit visibility is purely user-driven boolean, not persisted */
  cockpitVisible: boolean;
  /** T083 — recents picker modal visibility; purely user-driven */
  recentsPickerVisible: boolean;
  /** T135 — AI message picker modal visibility; purely user-driven */
  aiMessagesPickerVisible: boolean;
  /** T136 v2 — repeated AI picker shortcut toggles thinking entries while picker is open */
  aiMessagesPickerIncludeThinking: boolean;
  /** T379 — user-owned Latest AI category filters; session-scoped, not persisted. */
  cockpitAiActivityEnabledCategories: CockpitAiActivityEnabledCategories;
  /** T084/T377 — notifications; `autoDismissMs` makes low-severity notices transient. */
  notifications: Notification[];
  workspaceError: string | null;
  /** T396 — GUI-local default Kanban Start QA manual smoke gate; persisted, default false */
  defaultKanbanQaSmokeGate: boolean;
  /** T396 — GUI-local default Kanban Start Review/PR approval gate; persisted, default false */
  defaultKanbanReviewPrGate: boolean;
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
  hideDone: loadPref<boolean>("repohub-gui.hide-done", false),
  activeCockpitRailPanel: "session",
  sidebarHidden: loadPref<boolean>("repohub-gui.sidebar-hidden", false),
  defaultPiModel: loadPref<DefaultPiModel | null>("repohub-gui.default-pi-model", null),
  defaultPiThinkingLevel: loadPref<DefaultPiThinkingLevel>(
    "repohub-gui.default-pi-thinking-level",
    null,
  ),
  piHypaRuntimeCompressionEnabled: loadPref<boolean>(
    "repohub-gui.pi-hypa-runtime-compression-enabled",
    false,
  ),
  cockpitVisible: false, // not persisted — cockpit opens only through explicit user action
  recentsPickerVisible: false, // not persisted — ephemeral UI state
  aiMessagesPickerVisible: false, // not persisted — ephemeral UI state
  aiMessagesPickerIncludeThinking: false, // not persisted — assistant-only by default
  cockpitAiActivityEnabledCategories: DEFAULT_COCKPIT_AI_ACTIVITY_CATEGORIES, // not persisted — reset on app restart
  notifications: [],
  workspaceError: null,
  defaultKanbanQaSmokeGate: loadPref<boolean>("repohub-gui.kanban-default-qa-smoke-gate", false),
  defaultKanbanReviewPrGate: loadPref<boolean>("repohub-gui.kanban-default-review-pr-gate", false),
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
    hideDoneToggled(state) {
      state.hideDone = !state.hideDone;
      persistPref("repohub-gui.hide-done", state.hideDone);
    },
    cockpitRailPanelSet(state, action: PayloadAction<CockpitRailPanel>) {
      state.activeCockpitRailPanel = action.payload;
    },
    sidebarHiddenSet(state, action: PayloadAction<boolean>) {
      state.sidebarHidden = action.payload;
      persistPref("repohub-gui.sidebar-hidden", action.payload);
    },
    defaultPiModelSet(state, action: PayloadAction<DefaultPiModel>) {
      state.defaultPiModel = action.payload;
      persistPref("repohub-gui.default-pi-model", action.payload);
    },
    defaultPiModelCleared(state) {
      state.defaultPiModel = null;
      persistPref("repohub-gui.default-pi-model", null);
    },
    /** T340 — user chooses a GUI-local default thinking level */
    defaultPiThinkingLevelSet(state, action: PayloadAction<string>) {
      state.defaultPiThinkingLevel = action.payload;
      persistPref("repohub-gui.default-pi-thinking-level", action.payload);
    },
    /** T340 — user clears the GUI-local default thinking level (Use Pi default) */
    defaultPiThinkingLevelCleared(state) {
      state.defaultPiThinkingLevel = null;
      persistPref("repohub-gui.default-pi-thinking-level", null);
    },
    /** T414 — user toggles experimental runtime-attached Pi Hypa compression for future sessions */
    piHypaRuntimeCompressionEnabledSet(state, action: PayloadAction<boolean>) {
      state.piHypaRuntimeCompressionEnabled = action.payload;
      persistPref("repohub-gui.pi-hypa-runtime-compression-enabled", action.payload);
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
    /** T379 — user toggles Latest AI category filters; keep at least one category enabled. */
    cockpitAiActivityCategoryEnabledSet(
      state,
      action: PayloadAction<{ category: CockpitAiActivityCategory; enabled: boolean }>,
    ) {
      const next = {
        ...state.cockpitAiActivityEnabledCategories,
        [action.payload.category]: action.payload.enabled,
      };
      if (!next.assistant && !next.thinking && !next.tool) return;
      state.cockpitAiActivityEnabledCategories = next;
    },
    /** T084/T377 — push a notification; persistent unless it carries `autoDismissMs`. */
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
    /** T396 — user sets the default QA manual smoke gate for Kanban Start dialogs */
    defaultKanbanQaSmokeGateSet(state, action: PayloadAction<boolean>) {
      state.defaultKanbanQaSmokeGate = action.payload;
      persistPref("repohub-gui.kanban-default-qa-smoke-gate", action.payload);
    },
    /** T396 — user sets the default Review/PR approval gate for Kanban Start dialogs */
    defaultKanbanReviewPrGateSet(state, action: PayloadAction<boolean>) {
      state.defaultKanbanReviewPrGate = action.payload;
      persistPref("repohub-gui.kanban-default-review-pr-gate", action.payload);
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
  hideDoneToggled,
  cockpitRailPanelSet,
  sidebarHiddenSet,
  defaultPiModelSet,
  defaultPiModelCleared,
  defaultPiThinkingLevelSet,
  defaultPiThinkingLevelCleared,
  piHypaRuntimeCompressionEnabledSet,
  cockpitShown: userCockpitShown,
  cockpitHidden: userCockpitHidden,
  recentsPickerShown: userRecentsPickerShown,
  recentsPickerHidden: userRecentsPickerHidden,
  aiMessagesPickerShown: userAiMessagesPickerShown,
  aiMessagesPickerHidden: userAiMessagesPickerHidden,
  aiMessagesPickerThinkingToggled: userAiMessagesPickerThinkingToggled,
  cockpitAiActivityCategoryEnabledSet,
  notificationPush,
  notificationDismiss,
  workspaceErrorSet,
  defaultKanbanQaSmokeGateSet,
  defaultKanbanReviewPrGateSet,
} = uiPrefsSlice.actions;
