import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import { piRpcSessionRegistered, piRpcSessionUnregistered } from "./harnessSlice";
import { sessionRemoved, taskRemembered } from "./sessionsSlice";
import type { SidebarView, WorkspaceSummary } from "../../types";
import type { WorkspaceAutoSyncPreference } from "../../shared/workspaceAutoSync";
import type { CleanupPreference } from "../../shared/taskCleanup";
import type { ClaudeCodeSubscriptionSnapshot } from "../../shared/claudeCodeSubscription";
import {
  DEFAULT_COCKPIT_DIFF_FILTERS,
  type CockpitDiffCategory,
  type CockpitDiffFilters,
} from "../../shared/cockpitFacts";
import {
  DEFAULT_COCKPIT_AI_TOOL_GROUPS,
  type CockpitAiToolGroup,
  type CockpitAiToolGroups,
} from "../../shared/cockpitAiToolGroups";
import type { DefaultPiModel } from "../../shared/piModel";
import type { DefaultPiThinkingLevel } from "../../shared/piThinkingLevel";
import {
  getPivanStorageItem,
  setPivanStorageItem,
  removePivanStorageItem,
} from "../../lib/pivanStorage";
import {
  decodePreference,
  decodeKanbanStayPreferences,
  encodePreference,
} from "../../shared/diagnostics/preferenceCodec";

export type CockpitRailPanel =
  | "session"
  | "general"
  | "checklist"
  | "trace"
  | "friction"
  | "smoke-screenshots"
  | "plan"
  | "tech-spec"
  | "diff"
  | "git"
  | "ai"
  | "details";

type CockpitAiActivityCategory = "assistant" | "thinking" | "operator";
type CockpitAiActivityEnabledCategories = Record<CockpitAiActivityCategory, boolean>;

const DEFAULT_COCKPIT_AI_ACTIVITY_CATEGORIES: CockpitAiActivityEnabledCategories = {
  assistant: true,
  thinking: false,
  operator: false,
};

function anyAiFilterEnabled(
  categories: CockpitAiActivityEnabledCategories,
  toolGroups: CockpitAiToolGroups,
) {
  return Object.values(categories).some(Boolean) || Object.values(toolGroups).some(Boolean);
}

export interface CockpitAiSelection {
  sessionId: string;
  sessionPath: string | null;
  itemId: string;
}

export interface SmokeScreenshotSelection {
  rpcSessionId: string;
  workspaceRoot: string;
  taskPath: string;
  name: string;
  presentation?: "gallery" | "detail";
}

export interface Notification {
  id: string;
  type: "info" | "warning" | "error";
  message: string;
  autoDismissMs?: number;
  openCreator?: { workspaceRoot: string; rpcSessionId: string; cockpitSessionId: number };
}

interface NewSessionEpicPreference {
  workspaceRoot: string;
  epicId: string;
}

const NEW_SESSION_EPIC_KEY = "new-session-epic";

function loadNewSessionEpic(): NewSessionEpicPreference | null {
  const value = loadPref<unknown>(NEW_SESSION_EPIC_KEY, null);
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  if (
    !("workspaceRoot" in value) ||
    !("epicId" in value) ||
    Object.keys(value).length !== 2 ||
    typeof value.workspaceRoot !== "string" ||
    !value.workspaceRoot.trim() ||
    typeof value.epicId !== "string" ||
    !value.epicId.trim()
  )
    return null;
  return { workspaceRoot: value.workspaceRoot, epicId: value.epicId };
}

interface UiPrefsState {
  claudeCode: {
    value: ClaudeCodeSubscriptionSnapshot | null;
    requestId: string | null;
    applying: boolean;
    operation: "read" | "save" | "recheck" | null;
    error: string | null;
  };
  cleanup: {
    value: CleanupPreference | null;
    requestId: string | null;
    applying: boolean;
    operation: "read" | "save" | null;
    error: string | null;
  };
  workspaceAutoSync: {
    root: string | null;
    value: WorkspaceAutoSyncPreference | null;
    requestId: string | null;
    applying: boolean;
    error: string | null;
  };
  /** Presentation only; collection and current-run history remain mounted. */
  memoryIndicatorVisible: boolean;
  sidebarView: SidebarView;
  /** Files-local user intent, remembered only during this app session. */
  filesSubtab: "workspace" | "sources" | "built-ins";
  /** Nonpersisted token: delayed explicit file reveals cannot overwrite newer browsing intent. */
  fileBrowserIntentGeneration: number;
  /** Successful explicit directory reveal pulse for controlled scroll/search reconciliation. */
  fileBrowserRevealRevision: number;
  /** One-shot, nonpersisted repository reveal; group expansion and DOM refs stay in Sidebar. */
  gitRepositoryReveal: {
    workspaceRoot: string;
    taskPath: string;
    repoRoot: string;
    revision: number;
  } | null;
  sidebarWidth: number;
  hideDone: boolean;
  activeCockpitRailPanel: CockpitRailPanel;
  cockpitPanelIntentGeneration: number;
  sidebarHidden: boolean;
  /** T300 — GUI-local default model for fresh Pi sessions; null means use Pi default */
  defaultPiModel: DefaultPiModel | null;
  /** T340 — GUI-local default thinking level for fresh Pi sessions; null means use Pi default */
  defaultPiThinkingLevel: DefaultPiThinkingLevel;
  /** T057 — cockpit visibility is purely user-driven boolean, not persisted */
  cockpitVisible: boolean;
  /** T083 — recents picker modal visibility; purely user-driven */
  recentsPickerVisible: boolean;
  /** User-owned App Settings route; shared toolbar and /settings, never persisted. */
  appSettingsSection: "general" | "pi" | null;
  /** T379 — user-owned Latest AI category filters; session-scoped, not persisted. */
  cockpitAiActivityEnabledCategories: CockpitAiActivityEnabledCategories;
  /** Tool-type filters (Read, Write/Edit, Other); all off by default, session-scoped, not persisted. */
  cockpitAiToolGroups: CockpitAiToolGroups;
  /** App-run-wide Diff intent; independent categories, including all off. Never persisted. */
  cockpitDiffFilters: CockpitDiffFilters;
  /** Exact inspection pin; null follows Latest. One bounded, nonpersisted UI intent. */
  cockpitAiSelection: CockpitAiSelection | null;
  /** Lightweight per-open-session intent only; image resources stay in the active viewer. */
  smokeScreenshotBySession: Record<number, SmokeScreenshotSelection>;
  /** T084/T377 — notifications; `autoDismissMs` makes low-severity notices transient. */
  notifications: Notification[];
  workspaceError: string | null;
  /** T396 — GUI-local default Kanban Start QA manual smoke gate; persisted, default false */
  defaultKanbanQaSmokeGate: boolean;
  /** T396 — GUI-local default Kanban Start Review/PR approval gate; persisted, default false */
  defaultKanbanReviewPrGate: boolean;
  /** T147 — GUI-local default Kanban Start deploy/release approval gate; persisted, default false */
  defaultKanbanDeployReleaseGate: boolean;
  /** Latest explicit Details target; survives board navigation, never persisted. */
  kanbanDetailTarget: { workspaceRoot: string; taskPath: string } | null;
  /** Successful Start choice keyed by full workspace root; dialog drafts are local. */
  kanbanStayInKanbanByWorkspace: Record<string, boolean>;
  /** Single persisted intake default, not active navigation; cleared on workspace change. */
  newSessionEpic: NewSessionEpicPreference | null;
  /** App-wide persisted preference; each creation session captures its own consent. */
  guidedCreateAutostart: boolean;
}

function clearMismatchedWorkspaceIntent(
  state: UiPrefsState,
  action: PayloadAction<WorkspaceSummary>,
) {
  // Authoritative root facts, including initial hydration, own invalidation.
  // Loading/no summary and same-root catalog refresh never delete the default.
  const root = action.payload.root;
  for (const [id, selection] of Object.entries(state.smokeScreenshotBySession)) {
    if (root && selection.workspaceRoot !== root) delete state.smokeScreenshotBySession[Number(id)];
  }
  if (state.gitRepositoryReveal?.workspaceRoot !== root) state.gitRepositoryReveal = null;
  if (root && state.kanbanDetailTarget?.workspaceRoot !== root) state.kanbanDetailTarget = null;
  if (root && state.newSessionEpic && state.newSessionEpic.workspaceRoot !== root) {
    state.newSessionEpic = null;
    removePivanStorageItem(NEW_SESSION_EPIC_KEY);
  }
}

function loadPref<T>(key: string, fallback: T): T {
  try {
    return decodePreference(getPivanStorageItem(key), fallback);
  } catch {
    return fallback;
  }
}

function loadKanbanStayPreferences(): Record<string, boolean> {
  return decodeKanbanStayPreferences(getPivanStorageItem("kanban-stay-in-kanban-by-workspace"));
}

function persistPref<T>(key: string, value: T) {
  setPivanStorageItem(key, encodePreference(value));
}

const initialState: UiPrefsState = {
  claudeCode: { value: null, requestId: null, applying: false, operation: null, error: null },
  cleanup: { value: null, requestId: null, applying: false, operation: null, error: null },
  workspaceAutoSync: { root: null, value: null, requestId: null, applying: false, error: null },
  memoryIndicatorVisible: true,
  kanbanDetailTarget: null,
  kanbanStayInKanbanByWorkspace: {},
  newSessionEpic: null,
  guidedCreateAutostart: false,
  sidebarView: "pi-sessions" as SidebarView, // default to AI Sessions on restart
  filesSubtab: "workspace",
  sidebarWidth: loadPref<number>("sidebar-width", 310),
  hideDone: loadPref<boolean>("hide-done", false),
  activeCockpitRailPanel: "session",
  cockpitPanelIntentGeneration: 0,
  fileBrowserIntentGeneration: 0,
  fileBrowserRevealRevision: 0,
  gitRepositoryReveal: null,
  sidebarHidden: loadPref<boolean>("sidebar-hidden", false),
  defaultPiModel: loadPref<DefaultPiModel | null>("default-pi-model", null),
  defaultPiThinkingLevel: loadPref<DefaultPiThinkingLevel>("default-pi-thinking-level", null),
  cockpitVisible: false, // not persisted — cockpit opens only through explicit user action
  recentsPickerVisible: false, // not persisted — ephemeral UI state
  appSettingsSection: null,
  cockpitAiActivityEnabledCategories: DEFAULT_COCKPIT_AI_ACTIVITY_CATEGORIES, // not persisted — reset on app restart
  cockpitDiffFilters: DEFAULT_COCKPIT_DIFF_FILTERS,
  cockpitAiToolGroups: { ...DEFAULT_COCKPIT_AI_TOOL_GROUPS }, // not persisted — reset on app restart
  cockpitAiSelection: null,
  smokeScreenshotBySession: {},
  notifications: [],
  workspaceError: null,
  defaultKanbanQaSmokeGate: loadPref<boolean>("kanban-default-qa-smoke-gate", false),
  defaultKanbanReviewPrGate: loadPref<boolean>("kanban-default-review-pr-gate", false),
  defaultKanbanDeployReleaseGate: loadPref<boolean>("kanban-default-deploy-release-gate", false),
};

export const uiPrefsSlice = createSlice({
  name: "uiPrefs",
  initialState: () => ({
    ...initialState,
    memoryIndicatorVisible: loadPref<unknown>("memory-indicator-visible", true) !== false,
    kanbanStayInKanbanByWorkspace: loadKanbanStayPreferences(),
    newSessionEpic: loadNewSessionEpic(),
    guidedCreateAutostart: loadPref<unknown>("guided-create-autostart", false) === true,
  }),
  reducers: {
    memoryIndicatorVisibleSet(state, action: PayloadAction<boolean>) {
      state.memoryIndicatorVisible = action.payload;
      persistPref("memory-indicator-visible", action.payload);
    },
    appSettingsOpened(state, action: PayloadAction<"general" | "pi">) {
      state.appSettingsSection = action.payload;
    },
    appSettingsClosed(state) {
      state.appSettingsSection = null;
    },
    claudeCodeRequested(
      state,
      action: PayloadAction<{ requestId: string; operation: "read" | "save" | "recheck" }>,
    ) {
      state.claudeCode.requestId = action.payload.requestId;
      state.claudeCode.operation = action.payload.operation;
      state.claudeCode.applying = true;
      state.claudeCode.error = null;
    },
    claudeCodeReceived(
      state,
      action: PayloadAction<{ requestId: string; value: ClaudeCodeSubscriptionSnapshot }>,
    ) {
      if (state.claudeCode.requestId !== action.payload.requestId) return;
      state.claudeCode.value = action.payload.value;
      state.claudeCode.applying = false;
      state.claudeCode.error = null;
    },
    claudeCodeFailed(state, action: PayloadAction<{ requestId: string; error: string }>) {
      if (state.claudeCode.requestId !== action.payload.requestId) return;
      state.claudeCode.applying = false;
      state.claudeCode.error = action.payload.error;
    },
    cleanupRequested(state, action: PayloadAction<{ requestId: string; saving: boolean }>) {
      state.cleanup.requestId = action.payload.requestId;
      state.cleanup.applying = true;
      state.cleanup.operation = action.payload.saving ? "save" : "read";
      state.cleanup.error = null;
      // A fresh read must not present an old projection as the current saved file.
      if (!action.payload.saving) state.cleanup.value = null;
    },
    cleanupReceived(state, action: PayloadAction<{ requestId: string; value: CleanupPreference }>) {
      if (state.cleanup.requestId !== action.payload.requestId) return;
      state.cleanup.value = action.payload.value;
      state.cleanup.applying = false;
      state.cleanup.error = null;
    },
    cleanupFailed(state, action: PayloadAction<{ requestId: string; error: string }>) {
      if (state.cleanup.requestId !== action.payload.requestId) return;
      state.cleanup.applying = false;
      state.cleanup.error = action.payload.error;
    },
    workspaceAutoSyncRequested(
      state,
      action: PayloadAction<{ root: string | null; requestId: string }>,
    ) {
      const { root, requestId } = action.payload;
      state.workspaceAutoSync = {
        root,
        requestId,
        applying: true,
        error: null,
        value: state.workspaceAutoSync.root === root ? state.workspaceAutoSync.value : null,
      };
    },
    workspaceAutoSyncReceived(
      state,
      action: PayloadAction<{ requestId: string; value: WorkspaceAutoSyncPreference | null }>,
    ) {
      if (state.workspaceAutoSync.requestId !== action.payload.requestId) return;
      state.workspaceAutoSync.value = action.payload.value;
      state.workspaceAutoSync.applying = false;
      state.workspaceAutoSync.error = null;
    },
    workspaceAutoSyncFailed(state, action: PayloadAction<{ requestId: string; error: string }>) {
      if (state.workspaceAutoSync.requestId !== action.payload.requestId) return;
      state.workspaceAutoSync.applying = false;
      state.workspaceAutoSync.error = action.payload.error;
    },
    guidedCreateAutostartChosen(state, action: PayloadAction<boolean>) {
      state.guidedCreateAutostart = action.payload;
      persistPref("guided-create-autostart", action.payload);
    },
    newSessionEpicChosen(state, action: PayloadAction<{ workspaceRoot: string; epicId: string }>) {
      const { workspaceRoot, epicId } = action.payload;
      if (!workspaceRoot.trim() || !epicId.trim()) return;
      state.newSessionEpic = { workspaceRoot, epicId };
      persistPref(NEW_SESSION_EPIC_KEY, state.newSessionEpic);
    },
    kanbanDetailOpened(state, action: PayloadAction<{ workspaceRoot: string; taskPath: string }>) {
      state.kanbanDetailTarget = action.payload;
    },
    kanbanDetailClosed(state) {
      state.kanbanDetailTarget = null;
    },
    kanbanStartPreferenceCommitted(
      state,
      action: PayloadAction<{ workspaceRoot: string; stayInKanban: boolean }>,
    ) {
      const { workspaceRoot, stayInKanban } = action.payload;
      if (!workspaceRoot) return;
      state.kanbanStayInKanbanByWorkspace[workspaceRoot] = stayInKanban;
      persistPref("kanban-stay-in-kanban-by-workspace", state.kanbanStayInKanbanByWorkspace);
    },
    gitRepositoryRevealed(
      state,
      action: PayloadAction<{ workspaceRoot: string; taskPath: string; repoRoot: string }>,
    ) {
      state.fileBrowserIntentGeneration += 1;
      state.gitRepositoryReveal = {
        ...action.payload,
        revision: state.fileBrowserIntentGeneration,
      };
      state.sidebarView = "diff";
      state.sidebarHidden = false;
    },
    gitRepositoryRevealDismissed(state, action: PayloadAction<{ taskPath: string }>) {
      if (state.gitRepositoryReveal?.taskPath === action.payload.taskPath)
        state.gitRepositoryReveal = null;
    },
    sidebarViewChanged(state, action: PayloadAction<SidebarView>) {
      state.gitRepositoryReveal = null;
      state.fileBrowserIntentGeneration += 1;
      state.sidebarView = action.payload;
    },
    filesSubtabChanged(state, action: PayloadAction<UiPrefsState["filesSubtab"]>) {
      state.gitRepositoryReveal = null;
      state.fileBrowserIntentGeneration += 1;
      state.filesSubtab = action.payload;
    },
    fileBrowserRevealRequested(state) {
      state.gitRepositoryReveal = null;
      state.fileBrowserIntentGeneration += 1;
    },
    fileBrowserDirectoryRevealed(state, action: PayloadAction<UiPrefsState["filesSubtab"]>) {
      state.gitRepositoryReveal = null;
      state.fileBrowserRevealRevision += 1;
      state.sidebarView = "project";
      state.filesSubtab = action.payload;
      state.sidebarHidden = false;
    },
    workspaceBrowserRevealed(state) {
      state.gitRepositoryReveal = null;
      state.fileBrowserIntentGeneration += 1;
      state.sidebarView = "project";
      state.filesSubtab = "workspace";
    },
    sidebarWidthChanged(state, action: PayloadAction<number>) {
      state.sidebarWidth = action.payload;
      persistPref("sidebar-width", action.payload);
    },
    hideDoneToggled(state) {
      state.hideDone = !state.hideDone;
      persistPref("hide-done", state.hideDone);
    },
    cockpitRailPanelSet(state, action: PayloadAction<CockpitRailPanel>) {
      state.cockpitPanelIntentGeneration += 1;
      state.activeCockpitRailPanel = action.payload;
    },
    /** One-time validated prior intent; never ordinary live-event navigation. */
    recoveryTabsApplied(
      state,
      action: PayloadAction<{
        sidebarView?: SidebarView;
        filesSubtab?: UiPrefsState["filesSubtab"];
        cockpitPanel?: CockpitRailPanel;
      }>,
    ) {
      const { sidebarView, filesSubtab, cockpitPanel } = action.payload;
      if (sidebarView) state.sidebarView = sidebarView;
      if (filesSubtab) state.filesSubtab = filesSubtab;
      if (cockpitPanel) state.activeCockpitRailPanel = cockpitPanel;
    },
    sidebarHiddenSet(state, action: PayloadAction<boolean>) {
      state.gitRepositoryReveal = null;
      state.fileBrowserIntentGeneration += 1;
      state.sidebarHidden = action.payload;
      persistPref("sidebar-hidden", action.payload);
    },
    defaultPiModelSet(state, action: PayloadAction<DefaultPiModel>) {
      state.defaultPiModel = action.payload;
      persistPref("default-pi-model", action.payload);
    },
    defaultPiModelCleared(state) {
      state.defaultPiModel = null;
      persistPref("default-pi-model", null);
    },
    /** T340 — user chooses a GUI-local default thinking level */
    defaultPiThinkingLevelSet(state, action: PayloadAction<string>) {
      state.defaultPiThinkingLevel = action.payload;
      persistPref("default-pi-thinking-level", action.payload);
    },
    /** T340 — user clears the GUI-local default thinking level (Use Pi default) */
    defaultPiThinkingLevelCleared(state) {
      state.defaultPiThinkingLevel = null;
      persistPref("default-pi-thinking-level", null);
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
    cockpitAiToolInspected(
      state,
      action: PayloadAction<{
        sessionId: string;
        sessionPath: string | null;
        toolId: string;
        /** Group of the inspected call; enabled alongside the pin without touching other filters. */
        toolGroup?: CockpitAiToolGroup;
      }>,
    ) {
      if (!action.payload.sessionId || !action.payload.toolId) return;
      state.cockpitAiSelection = {
        sessionId: action.payload.sessionId,
        sessionPath: action.payload.sessionPath,
        itemId: `tool:${action.payload.toolId}`,
      };
      if (action.payload.toolGroup) state.cockpitAiToolGroups[action.payload.toolGroup] = true;
      state.cockpitPanelIntentGeneration += 1;
      state.activeCockpitRailPanel = "ai";
    },
    cockpitAiMessageInspected(
      state,
      action: PayloadAction<CockpitAiSelection & { category: "assistant" | "thinking" }>,
    ) {
      const { sessionId, sessionPath, itemId, category } = action.payload;
      if (!sessionId || !itemId.startsWith(`${category}:`)) return;
      state.cockpitAiSelection = { sessionId, sessionPath, itemId };
      state.cockpitAiActivityEnabledCategories[category] = true;
      state.cockpitPanelIntentGeneration += 1;
      state.activeCockpitRailPanel = "ai";
    },
    cockpitAiSelectionChanged(state, action: PayloadAction<CockpitAiSelection | null>) {
      state.cockpitAiSelection = action.payload;
    },
    smokeScreenshotSelected(
      state,
      action: PayloadAction<SmokeScreenshotSelection & { cockpitSessionId: number }>,
    ) {
      const { cockpitSessionId, ...selection } = action.payload;
      state.smokeScreenshotBySession[cockpitSessionId] = selection;
    },
    cockpitDiffCategoryToggled(state, action: PayloadAction<CockpitDiffCategory>) {
      const category = action.payload;
      state.cockpitDiffFilters[category] = !state.cockpitDiffFilters[category];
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
      if (!anyAiFilterEnabled(next, state.cockpitAiToolGroups)) return;
      state.cockpitAiActivityEnabledCategories = next;
      state.cockpitAiSelection = null;
    },
    /** T1830 — user toggles a top-level tool-type filter; at least one filter of any kind stays enabled. */
    cockpitAiToolGroupEnabledSet(
      state,
      action: PayloadAction<{ group: CockpitAiToolGroup; enabled: boolean }>,
    ) {
      const next = { ...state.cockpitAiToolGroups, [action.payload.group]: action.payload.enabled };
      if (!anyAiFilterEnabled(state.cockpitAiActivityEnabledCategories, next)) return;
      state.cockpitAiToolGroups = next;
      state.cockpitAiSelection = null;
    },
    /** T084/T377 — push a notification; persistent unless it carries `autoDismissMs`. */
    notificationPush(state, action: PayloadAction<Notification>) {
      // IDs also key the rendered banners: repeated observations update one slot.
      const index = state.notifications.findIndex((notice) => notice.id === action.payload.id);
      if (index < 0) state.notifications.push(action.payload);
      else state.notifications[index] = action.payload;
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
      persistPref("kanban-default-qa-smoke-gate", action.payload);
    },
    /** T396 — user sets the default Review/PR approval gate for Kanban Start dialogs */
    defaultKanbanReviewPrGateSet(state, action: PayloadAction<boolean>) {
      state.defaultKanbanReviewPrGate = action.payload;
      persistPref("kanban-default-review-pr-gate", action.payload);
    },
    /** T147 — user sets the default deploy/release approval gate for Kanban Start dialogs */
    defaultKanbanDeployReleaseGateSet(state, action: PayloadAction<boolean>) {
      state.defaultKanbanDeployReleaseGate = action.payload;
      persistPref("kanban-default-deploy-release-gate", action.payload);
    },
  },
  extraReducers: (builder) => {
    builder.addCase("selection/taskOpened", (state) => {
      state.fileBrowserIntentGeneration += 1;
      state.gitRepositoryReveal = null;
      state.sidebarView = "tasks";
    });
    // Invalidate intent from public lifecycle facts; Idle/artifact clear are not close.
    builder.addCase(sessionRemoved, (state, action) => {
      delete state.smokeScreenshotBySession[action.payload];
    });
    builder.addCase(piRpcSessionUnregistered, (state, action) => {
      delete state.smokeScreenshotBySession[action.payload];
    });
    builder.addCase(piRpcSessionRegistered, (state, action) => {
      const payload = action.payload;
      if (typeof payload === "number") return;
      const selection = state.smokeScreenshotBySession[payload.cockpitSessionId];
      if (selection && selection.rpcSessionId !== payload.rpcSessionId)
        delete state.smokeScreenshotBySession[payload.cockpitSessionId];
    });
    builder.addCase(taskRemembered, (state, action) => {
      const selection = state.smokeScreenshotBySession[action.payload.sessionId];
      if (selection && selection.taskPath !== action.payload.taskPath)
        delete state.smokeScreenshotBySession[action.payload.sessionId];
    });
    // Public fact names avoid importing a feature into the shared preference owner.
    builder.addMatcher(
      (action): action is PayloadAction<WorkspaceSummary> =>
        action.type === "workspace/workspaceLoaded" || action.type === "workspace/summaryRefreshed",
      clearMismatchedWorkspaceIntent,
    );
  },
});

export const {
  memoryIndicatorVisibleSet,
  appSettingsOpened,
  appSettingsClosed,
  claudeCodeRequested,
  claudeCodeReceived,
  claudeCodeFailed,
  cleanupRequested,
  cleanupReceived,
  cleanupFailed,
  workspaceAutoSyncRequested,
  workspaceAutoSyncReceived,
  workspaceAutoSyncFailed,
  newSessionEpicChosen,
  guidedCreateAutostartChosen,
  sidebarViewChanged,
  gitRepositoryRevealed,
  gitRepositoryRevealDismissed,
  filesSubtabChanged,
  workspaceBrowserRevealed,
  fileBrowserRevealRequested,
  fileBrowserDirectoryRevealed,
  sidebarWidthChanged,
  hideDoneToggled,
  cockpitRailPanelSet,
  sidebarHiddenSet,
  defaultPiModelSet,
  defaultPiModelCleared,
  defaultPiThinkingLevelSet,
  defaultPiThinkingLevelCleared,
  cockpitShown: userCockpitShown,
  cockpitHidden: userCockpitHidden,
  recentsPickerShown: userRecentsPickerShown,
  recentsPickerHidden: userRecentsPickerHidden,
  cockpitAiActivityCategoryEnabledSet,
  cockpitAiToolGroupEnabledSet,
  cockpitDiffCategoryToggled,
  cockpitAiToolInspected,
  cockpitAiMessageInspected,
  cockpitAiSelectionChanged,
  smokeScreenshotSelected,
  notificationPush,
  notificationDismiss,
  workspaceErrorSet,
  defaultKanbanQaSmokeGateSet,
  defaultKanbanReviewPrGateSet,
  defaultKanbanDeployReleaseGateSet,
  kanbanStartPreferenceCommitted,
  kanbanDetailOpened,
  kanbanDetailClosed,
} = uiPrefsSlice.actions;
