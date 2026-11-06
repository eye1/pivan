import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import { piRpcSessionRegistered, piRpcSessionUnregistered } from "./harnessSlice";
import { sessionRemoved, taskRemembered } from "./sessionsSlice";
import type { SidebarView, WorkspaceSummary } from "../../types";
import type { ArtifactBackupProjection, ArtifactBackupSnapshot } from "../../shared/artifactBackup";
import type { WorkspaceAutoSyncPreference } from "../../shared/workspaceAutoSync";
import type { CleanupPreference } from "../../shared/taskCleanup";
import {
  DEFAULT_COCKPIT_DIFF_FILTERS,
  type CockpitDiffCategory,
  type CockpitDiffFilters,
} from "../../shared/cockpitFacts";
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

type CockpitAiActivityCategory = "assistant" | "thinking" | "tool" | "operator";
type CockpitAiActivityEnabledCategories = Record<CockpitAiActivityCategory, boolean>;

const DEFAULT_COCKPIT_AI_ACTIVITY_CATEGORIES: CockpitAiActivityEnabledCategories = {
  assistant: true,
  thinking: false,
  tool: false,
  operator: false,
};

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
  cleanup: {
    value: CleanupPreference | null;
    requestId: string | null;
    applying: boolean;
    operation: "read" | "save" | null;
    error: string | null;
  };
  artifactBackup: ArtifactBackupProjection;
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
  filesSubtab: "workspace" | "sources";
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
  cleanup: { value: null, requestId: null, applying: false, operation: null, error: null },
  artifactBackup: {
    observation: null,
    reconnectRevision: 0,
    root: null,
    snapshot: null,
    aliases: [],
    aliasesRequestId: null,
    aliasesError: null,
    requestId: null,
    applying: false,
    error: null,
  },
  workspaceAutoSync: { root: null, value: null, requestId: null, applying: false, error: null },
  memoryIndicatorVisible: true,
  kanbanDetailTarget: null,
  kanbanStayInKanbanByWorkspace: {},
  newSessionEpic: null,
  guidedCreateAutostart: false,
  sidebarView: "tasks" as SidebarView, // default to Tasks tab on restart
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
    artifactBackupObservationStarted(
      state,
      action: PayloadAction<{ root: string | null; observerId: string }>,
    ) {
      const previous = state.artifactBackup;
      const sameRoot = previous.root === action.payload.root;
      state.artifactBackup = {
        root: action.payload.root,
        snapshot: sameRoot ? previous.snapshot : null,
        aliases: sameRoot ? previous.aliases : [],
        aliasesRequestId: sameRoot ? previous.aliasesRequestId : null,
        aliasesError: sameRoot ? previous.aliasesError : null,
        requestId: sameRoot ? previous.requestId : null,
        applying: sameRoot && previous.applying,
        error: sameRoot ? previous.error : null,
        reconnectRevision: previous.reconnectRevision,
        observation: {
          id: action.payload.observerId,
          readError: sameRoot ? (previous.observation?.readError ?? null) : null,
          subscriptionError: sameRoot ? (previous.observation?.subscriptionError ?? null) : null,
        },
      };
    },
    artifactBackupObservationRetired(state, action: PayloadAction<{ observerId: string }>) {
      const observation = state.artifactBackup.observation;
      if (observation?.id === action.payload.observerId) observation.id = "";
    },
    artifactBackupConnected(state, action: PayloadAction<{ observerId: string }>) {
      const observation = state.artifactBackup.observation;
      if (observation?.id === action.payload.observerId) observation.subscriptionError = null;
    },
    artifactBackupObservationFailed(
      state,
      action: PayloadAction<{ observerId: string; source: "read" | "subscription" }>,
    ) {
      const observation = state.artifactBackup.observation;
      if (observation?.id !== action.payload.observerId) return;
      if (action.payload.source === "read")
        observation.readError =
          "Artifact backup status unavailable; reload backup status to reconnect.";
      else
        observation.subscriptionError =
          "Artifact backup status subscription unavailable; reload backup status to reconnect.";
    },
    artifactBackupReconnectRequested(state) {
      state.artifactBackup.reconnectRevision += 1;
    },
    artifactBackupRequested(
      state,
      action: PayloadAction<{ root: string | null; requestId: string; aliasesOnly?: boolean }>,
    ) {
      const previous = state.artifactBackup;
      state.artifactBackup = {
        ...previous,
        observation: previous.root === action.payload.root ? previous.observation : null,
        root: action.payload.root,
        requestId: action.payload.aliasesOnly ? previous.requestId : action.payload.requestId,
        applying: action.payload.aliasesOnly ? previous.applying : true,
        error: previous.root === action.payload.root ? previous.error : null,
        snapshot: previous.root === action.payload.root ? previous.snapshot : null,
        aliases: previous.root === action.payload.root ? previous.aliases : [],
        aliasesRequestId: action.payload.aliasesOnly
          ? action.payload.requestId
          : previous.aliasesRequestId,
        aliasesError: previous.root === action.payload.root ? previous.aliasesError : null,
      };
    },
    artifactBackupReceived(
      state,
      action: PayloadAction<{
        snapshot: ArtifactBackupSnapshot;
        requestId?: string;
        observerId?: string;
        statusRead?: boolean;
      }>,
    ) {
      const projection = state.artifactBackup;
      const { snapshot, requestId, observerId, statusRead } = action.payload;
      if (
        (observerId && projection.observation?.id !== observerId) ||
        projection.root !== snapshot.workspaceRoot ||
        (requestId && projection.requestId !== requestId)
      )
        return;
      const previous = projection.snapshot;
      if (
        !previous ||
        snapshot.generation > previous.generation ||
        (snapshot.generation === previous.generation && snapshot.sequence >= previous.sequence)
      )
        projection.snapshot = snapshot;
      if (statusRead && projection.observation) projection.observation.readError = null;
      if (requestId) {
        projection.applying = false;
        projection.error = null;
      }
    },
    artifactBackupAliasesReceived(
      state,
      action: PayloadAction<{ requestId: string; aliases: string[]; aliasesOnly?: boolean }>,
    ) {
      const projection = state.artifactBackup;
      const requestId = action.payload.aliasesOnly
        ? projection.aliasesRequestId
        : projection.requestId;
      if (requestId !== action.payload.requestId) return;
      projection.aliases = action.payload.aliases;
      projection.aliasesError = null;
    },
    artifactBackupFailed(
      state,
      action: PayloadAction<{ requestId: string; error: string; aliasesOnly?: boolean }>,
    ) {
      if (action.payload.aliasesOnly) {
        if (state.artifactBackup.aliasesRequestId === action.payload.requestId)
          state.artifactBackup.aliasesError = action.payload.error;
        return;
      }
      if (state.artifactBackup.requestId !== action.payload.requestId) return;
      state.artifactBackup.applying = false;
      state.artifactBackup.error = action.payload.error;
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
      action: PayloadAction<{ sessionId: string; sessionPath: string | null; toolId: string }>,
    ) {
      if (!action.payload.sessionId || !action.payload.toolId) return;
      state.cockpitAiSelection = {
        sessionId: action.payload.sessionId,
        sessionPath: action.payload.sessionPath,
        itemId: `tool:${action.payload.toolId}`,
      };
      state.cockpitAiActivityEnabledCategories.tool = true;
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
      if (!Object.values(next).some(Boolean)) return;
      state.cockpitAiActivityEnabledCategories = next;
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
  artifactBackupObservationStarted,
  artifactBackupObservationRetired,
  artifactBackupConnected,
  artifactBackupObservationFailed,
  artifactBackupReconnectRequested,
  artifactBackupRequested,
  artifactBackupReceived,
  artifactBackupAliasesReceived,
  artifactBackupFailed,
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
