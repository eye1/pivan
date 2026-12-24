import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import { piRpcSessionRegistered, piRpcSessionUnregistered } from "./harnessSlice";
import { sessionRemoved, taskRemembered } from "./sessionsSlice";
import type { SidebarView, WorkspaceSummary } from "../../types";
import type { CleanupPreference } from "../../shared/taskCleanup";
import type { ClaudeCodeSubscriptionSnapshot } from "../../shared/claudeCodeSubscription";
import {
  DEFAULT_COCKPIT_AI_TOOL_GROUPS,
  type CockpitAiToolGroup,
  type CockpitAiToolGroups,
} from "../../shared/cockpitAiToolGroups";
import type { DefaultPiModel } from "../../shared/piModel";
import { normalizeThinkingLevel, type DefaultPiThinkingLevel } from "../../shared/piThinkingLevel";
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
  | "brief"
  | "checklist"
  | "trace"
  | "friction"
  | "smoke-screenshots"
  | "plan"
  | "tech-spec"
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

export type AiSessionDefaultRole = "planner" | "implementation" | "epic";
interface AiSessionDefaultPair {
  model: DefaultPiModel | null;
  thinking: DefaultPiThinkingLevel;
}
export type AiSessionDefaults = Record<AiSessionDefaultRole, AiSessionDefaultPair>;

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
  sidebarView: SidebarView;
  filesSubtab: "workspace" | "sources" | "built-ins";
  aiSessionsSubtab: "open" | "pinned";
  fileBrowserIntentGeneration: number;
  fileBrowserRevealRevision: number;
  gitRepositoryReveal: {
    workspaceRoot: string;
    taskPath: string;
    repoRoot: string;
    revision: number;
  } | null;
  sidebarWidth: number;
  hideDone: boolean;
  activeCockpitRailPanel: CockpitRailPanel;
  epicBriefPanelOwner?: string;
  epicBriefBySession: Record<number, { rpcSessionId: string; path: string }>;
  cockpitPanelIntentGeneration: number;
  sidebarHidden: boolean;
  aiSessionDefaults: AiSessionDefaults;
  cockpitVisible: boolean;
  recentsPickerVisible: boolean;
  appSettingsSection: "general" | "pi" | null;
  cockpitAiActivityEnabledCategories: CockpitAiActivityEnabledCategories;
  cockpitAiToolGroups: CockpitAiToolGroups;
  cockpitAiSelection: CockpitAiSelection | null;
  smokeScreenshotBySession: Record<number, SmokeScreenshotSelection>;
  notifications: Notification[];
  workspaceError: string | null;
  showKanbanStartApprovalOptions: boolean;
  kanbanDetailTarget: { workspaceRoot: string; taskPath: string } | null;
  kanbanStayInKanbanByWorkspace: Record<string, boolean>;
  newSessionEpic: NewSessionEpicPreference | null;
  guidedCreateAutostart: boolean;
  restoreOpenSessions: boolean;
}

function clearMismatchedWorkspaceIntent(
  state: UiPrefsState,
  action: PayloadAction<WorkspaceSummary>,
) {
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

const AI_SESSION_DEFAULTS_KEY = "ai-session-defaults";

function decodeDefaultModel(value: unknown): DefaultPiModel | null {
  if (
    !value ||
    typeof value !== "object" ||
    !("provider" in value) ||
    !("id" in value) ||
    typeof value.provider !== "string" ||
    !value.provider.trim() ||
    typeof value.id !== "string" ||
    !value.id.trim()
  )
    return null;
  return { provider: value.provider, id: value.id };
}

function decodeDefaultPair(value: unknown): AiSessionDefaultPair {
  if (!value || typeof value !== "object") return { model: null, thinking: null };
  return {
    model: decodeDefaultModel("model" in value ? value.model : null),
    thinking: normalizeThinkingLevel("thinking" in value ? value.thinking : null),
  };
}

function loadAiSessionDefaults(): AiSessionDefaults {
  const stored = getPivanStorageItem(AI_SESSION_DEFAULTS_KEY);
  if (stored === null) {
    const model = getPivanStorageItem("default-pi-model");
    const thinking = getPivanStorageItem("default-pi-thinking-level");
    const legacy = {
      model: decodeDefaultModel(decodePreference<unknown>(model, null)),
      thinking: normalizeThinkingLevel(decodePreference<unknown>(thinking, null)),
    };
    const migrated: AiSessionDefaults = {
      planner: legacy,
      implementation: { ...legacy },
      epic: { model: null, thinking: null },
    };
    if (model !== null || thinking !== null) persistPref(AI_SESSION_DEFAULTS_KEY, migrated);
    return migrated;
  }
  const value = decodePreference<Partial<AiSessionDefaults> | null>(stored, null);
  return {
    planner: decodeDefaultPair(value?.planner),
    implementation: decodeDefaultPair(value?.implementation),
    epic: decodeDefaultPair(value?.epic),
  };
}

const initialState: Omit<UiPrefsState, "aiSessionDefaults"> = {
  claudeCode: { value: null, requestId: null, applying: false, operation: null, error: null },
  cleanup: { value: null, requestId: null, applying: false, operation: null, error: null },
  kanbanDetailTarget: null,
  kanbanStayInKanbanByWorkspace: {},
  newSessionEpic: null,
  guidedCreateAutostart: false,
  restoreOpenSessions: true,
  sidebarView: "pi-sessions" as SidebarView,
  filesSubtab: "workspace",
  aiSessionsSubtab: "open",
  sidebarWidth: loadPref<number>("sidebar-width", 310),
  hideDone: loadPref<boolean>("hide-done", false),
  activeCockpitRailPanel: "session",
  cockpitPanelIntentGeneration: 0,
  fileBrowserIntentGeneration: 0,
  fileBrowserRevealRevision: 0,
  gitRepositoryReveal: null,
  sidebarHidden: loadPref<boolean>("sidebar-hidden", false),
  cockpitVisible: false,
  recentsPickerVisible: false,
  appSettingsSection: null,
  cockpitAiActivityEnabledCategories: DEFAULT_COCKPIT_AI_ACTIVITY_CATEGORIES,
  cockpitAiToolGroups: { ...DEFAULT_COCKPIT_AI_TOOL_GROUPS },
  cockpitAiSelection: null,
  smokeScreenshotBySession: {},
  epicBriefBySession: {},
  notifications: [],
  workspaceError: null,
  showKanbanStartApprovalOptions:
    loadPref<unknown>("kanban-show-start-approval-options", false) === true,
};

export const uiPrefsSlice = createSlice({
  name: "uiPrefs",
  initialState: () => ({
    ...initialState,
    aiSessionDefaults: loadAiSessionDefaults(),
    kanbanStayInKanbanByWorkspace: loadKanbanStayPreferences(),
    newSessionEpic: loadNewSessionEpic(),
    guidedCreateAutostart: loadPref<unknown>("guided-create-autostart", false) === true,
    restoreOpenSessions: loadPref<unknown>("restore-open-sessions", true) !== false,
  }),
  reducers: {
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
    restoreOpenSessionsSet(state, action: PayloadAction<boolean>) {
      state.restoreOpenSessions = action.payload;
      persistPref("restore-open-sessions", action.payload);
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
      if (action.payload === "pi-sessions") state.aiSessionsSubtab = "open";
    },
    userAiSessionsSubtabChanged(state, action: PayloadAction<UiPrefsState["aiSessionsSubtab"]>) {
      state.aiSessionsSubtab = action.payload;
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
    cockpitRailPanelSet(
      state,
      action: PayloadAction<CockpitRailPanel | { panel: "brief"; rpcSessionId: string }>,
    ) {
      const target = action.payload;
      state.cockpitPanelIntentGeneration += 1;
      state.activeCockpitRailPanel = typeof target === "string" ? target : target.panel;
      state.epicBriefPanelOwner = typeof target === "string" ? undefined : target.rpcSessionId;
    },
    userEpicBriefSelected(
      state,
      action: PayloadAction<{ cockpitSessionId: number; rpcSessionId: string; path: string }>,
    ) {
      const { cockpitSessionId, rpcSessionId, path } = action.payload;
      state.epicBriefBySession[cockpitSessionId] = { rpcSessionId, path };
    },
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
    aiSessionDefaultChanged(
      state,
      {
        payload,
      }: PayloadAction<
        { role: AiSessionDefaultRole } & (
          | { field: "model"; value: DefaultPiModel | null }
          | { field: "thinking"; value: DefaultPiThinkingLevel }
        )
      >,
    ) {
      const pair = state.aiSessionDefaults[payload.role];
      if (payload.field === "model") pair.model = payload.value;
      else pair.thinking = payload.value;
      persistPref(AI_SESSION_DEFAULTS_KEY, state.aiSessionDefaults);
    },
    cockpitShown(state) {
      state.cockpitVisible = true;
    },
    cockpitHidden(state) {
      state.cockpitVisible = false;
    },
    recentsPickerShown(state) {
      state.recentsPickerVisible = true;
    },
    recentsPickerHidden(state) {
      state.recentsPickerVisible = false;
    },
    cockpitAiToolInspected(
      state,
      action: PayloadAction<{
        sessionId: string;
        sessionPath: string | null;
        toolId: string;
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
    cockpitAiToolGroupEnabledSet(
      state,
      action: PayloadAction<{ group: CockpitAiToolGroup; enabled: boolean }>,
    ) {
      const next = { ...state.cockpitAiToolGroups, [action.payload.group]: action.payload.enabled };
      if (!anyAiFilterEnabled(state.cockpitAiActivityEnabledCategories, next)) return;
      state.cockpitAiToolGroups = next;
      state.cockpitAiSelection = null;
    },
    notificationPush(state, action: PayloadAction<Notification>) {
      const index = state.notifications.findIndex((notice) => notice.id === action.payload.id);
      if (index < 0) state.notifications.push(action.payload);
      else state.notifications[index] = action.payload;
    },
    notificationDismiss(state, action: PayloadAction<string>) {
      state.notifications = state.notifications.filter((n) => n.id !== action.payload);
    },
    workspaceErrorSet(state, action: PayloadAction<string | null>) {
      if (state.workspaceError === action.payload) return;
      state.workspaceError = action.payload;
    },
    showKanbanStartApprovalOptionsSet(state, action: PayloadAction<boolean>) {
      state.showKanbanStartApprovalOptions = action.payload;
      persistPref("kanban-show-start-approval-options", action.payload);
    },
  },
  extraReducers: (builder) => {
    builder.addCase("selection/taskOpened", (state) => {
      state.fileBrowserIntentGeneration += 1;
      state.gitRepositoryReveal = null;
      state.sidebarView = "tasks";
    });
    builder.addCase(sessionRemoved, (state, action) => {
      delete state.smokeScreenshotBySession[action.payload];
      delete state.epicBriefBySession[action.payload];
    });
    builder.addCase(piRpcSessionUnregistered, (state, action) => {
      delete state.smokeScreenshotBySession[action.payload];
      delete state.epicBriefBySession[action.payload];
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
    builder.addMatcher(
      (action): action is PayloadAction<WorkspaceSummary> =>
        action.type === "workspace/workspaceLoaded" || action.type === "workspace/summaryRefreshed",
      clearMismatchedWorkspaceIntent,
    );
  },
});

export const {
  restoreOpenSessionsSet,
  appSettingsOpened,
  appSettingsClosed,
  claudeCodeRequested,
  claudeCodeReceived,
  claudeCodeFailed,
  cleanupRequested,
  cleanupReceived,
  cleanupFailed,
  newSessionEpicChosen,
  guidedCreateAutostartChosen,
  sidebarViewChanged,
  userAiSessionsSubtabChanged,
  gitRepositoryRevealed,
  gitRepositoryRevealDismissed,
  filesSubtabChanged,
  workspaceBrowserRevealed,
  fileBrowserRevealRequested,
  fileBrowserDirectoryRevealed,
  sidebarWidthChanged,
  hideDoneToggled,
  cockpitRailPanelSet,
  userEpicBriefSelected,
  sidebarHiddenSet,
  aiSessionDefaultChanged,
  cockpitShown: userCockpitShown,
  cockpitHidden: userCockpitHidden,
  recentsPickerShown: userRecentsPickerShown,
  recentsPickerHidden: userRecentsPickerHidden,
  cockpitAiActivityCategoryEnabledSet,
  cockpitAiToolGroupEnabledSet,
  cockpitAiToolInspected,
  cockpitAiMessageInspected,
  cockpitAiSelectionChanged,
  smokeScreenshotSelected,
  notificationPush,
  notificationDismiss,
  workspaceErrorSet,
  showKanbanStartApprovalOptionsSet,
  kanbanStartPreferenceCommitted,
  kanbanDetailOpened,
  kanbanDetailClosed,
} = uiPrefsSlice.actions;
