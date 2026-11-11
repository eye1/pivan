import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { LogTailSnapshot, LogPreviewView } from "../../../shared/logTail";
import type {
  MarkdownMode,
  OpenTab,
  AgentDiffTab,
  TabEditorViewState,
  RecentFilePosition,
} from "../../../shared/editorTabs";
import type { EditRecord } from "../../../shared/cockpitFacts";
import type { WorkspaceSummary } from "../../../types";
import { EDITOR_EMPTY_TAB_ID, LIVE_COCKPIT_TAB_ID } from "../../../shared/editorTabs";
import { buildTabId } from "../../../parsers/path-helpers";
import { inferLanguage } from "../../../parsers/path-helpers";
import { canShowAllEdits, initialWindowStart } from "../../../shared/editWindow";

// Tabs slice — owns open tabs, active tab, markdown mode settings.
// Largest slice (~400 LOC). Editor content per-keystroke stays local (A4);
// only saved content lives here. Autosave dispatches `contentSaved` with
// full content. `contentLoaded` on open/refresh from disk.

interface TabsState {
  byId: Record<string, OpenTab>;
  order: string[];
  activeTabId: string | null;
  previousActiveTabId: string | null;
  activationRequestId: number;
  /** Eligible explicit views, most recent first; transient and bounded by open tabs. */
  documentViewHistory: string[];
  documentWorkspaceRoot: string | null;
  markdownModeByTabId: Record<string, MarkdownMode>;
  markdownModeByPath: Record<string, MarkdownMode>;
  editorViewStateByTabId: Record<string, TabEditorViewState>;
  editRevisionByTabId: Record<string, number>;
  globalMarkdownMode: MarkdownMode;
}

const initialState: TabsState = {
  byId: {},
  order: [],
  activeTabId: null,
  previousActiveTabId: null,
  activationRequestId: 0,
  documentViewHistory: [],
  documentWorkspaceRoot: null,
  markdownModeByTabId: {},
  markdownModeByPath: {},
  editorViewStateByTabId: {},
  editRevisionByTabId: {},
  globalMarkdownMode: "source",
};

function isRecallEligible(state: TabsState, tab: OpenTab | undefined) {
  return (
    tab?.kind === "project-file" ||
    tab?.kind === "task-artifact" ||
    tab?.kind === "built-in" ||
    (tab?.kind === "log-preview" && tab.workspace === state.documentWorkspaceRoot)
  );
}

function recordDocumentView(state: TabsState, tabId: string | null) {
  const tab = tabId ? state.byId[tabId] : undefined;
  if (!tab || !isRecallEligible(state, tab)) return;
  state.documentViewHistory = [
    tab.id,
    ...(state.documentViewHistory ?? []).filter((id) => id !== tab.id),
  ];
}

function scopeDocumentHistory(state: TabsState, action: PayloadAction<WorkspaceSummary>) {
  if (state.documentWorkspaceRoot === action.payload.root) return;
  state.documentWorkspaceRoot = action.payload.root;
  state.documentViewHistory = [];
}

export const tabsSlice = createSlice({
  name: "tabs",
  initialState,
  reducers: {
    /** Open a new tab or replace an existing one with same id. */
    tabOpened(state, action: PayloadAction<OpenTab>) {
      const tab = action.payload;
      if (!state.byId[tab.id]) {
        state.order.push(tab.id);
      }
      state.byId[tab.id] = tab;
      state.previousActiveTabId = state.activeTabId;
      state.activeTabId = tab.id;
      state.activationRequestId = (state.activationRequestId ?? 0) + 1;
      recordDocumentView(state, tab.id);
    },

    /** Explicit return navigation never reopens a file or replaces its buffer. */
    editorOpened(state) {
      const tabId =
        (state.documentViewHistory ?? []).find((id) => {
          return isRecallEligible(state, state.byId[id]);
        }) ?? EDITOR_EMPTY_TAB_ID;
      if (state.activeTabId !== tabId) state.previousActiveTabId = state.activeTabId;
      state.activeTabId = tabId;
      state.activationRequestId = (state.activationRequestId ?? 0) + 1;
      recordDocumentView(state, tabId);
    },

    logPreviewOpened(
      state,
      action: PayloadAction<{ workspace: string; lifetime: string; snapshot: LogTailSnapshot }>,
    ) {
      const { workspace, snapshot, lifetime } = action.payload;
      const id = `log-preview:${JSON.stringify([workspace, snapshot.path])}`;
      if (!state.byId[id]) {
        state.order.push(id);
        state.byId[id] = {
          id,
          path: snapshot.path,
          name: `${snapshot.path.split("/").pop() ?? snapshot.path} (log)`,
          content: "",
          savedContent: "",
          isDirty: false,
          language: "plaintext",
          isMarkdown: false,
          isImage: false,
          imageUrl: null,
          isReadOnly: true,
          kind: "log-preview",
          workspace,
          lifetime,
          snapshot,
          autoRefresh: true,
          refreshRequest: 0,
          refreshSettled: 0,
        };
      }
      state.previousActiveTabId = state.activeTabId;
      state.activeTabId = id;
      state.activationRequestId = (state.activationRequestId ?? 0) + 1;
      recordDocumentView(state, id);
    },
    logAutoRefreshChanged(state, action: PayloadAction<{ tabId: string; enabled: boolean }>) {
      const tab = state.byId[action.payload.tabId];
      if (tab?.kind === "log-preview") tab.autoRefresh = action.payload.enabled;
    },
    logRefreshRequested(state, action: PayloadAction<string>) {
      const tab = state.byId[action.payload];
      if (tab?.kind === "log-preview") tab.refreshRequest++;
    },
    logRefreshCancelled(
      state,
      action: PayloadAction<{ tabId: string; lifetime: string; request: number }>,
    ) {
      const { tabId, lifetime, request } = action.payload;
      const tab = state.byId[tabId];
      if (
        tab?.kind === "log-preview" &&
        tab.lifetime === lifetime &&
        tab.refreshRequest === request
      )
        tab.refreshSettled = request;
    },
    logSnapshotReceived(
      state,
      action: PayloadAction<{
        tabId: string;
        lifetime: string;
        request: number;
        automatic: boolean;
        snapshot: LogTailSnapshot;
      }>,
    ) {
      const { tabId, lifetime, request, automatic, snapshot } = action.payload;
      const tab = state.byId[tabId];
      if (
        tab?.kind !== "log-preview" ||
        tab.lifetime !== lifetime ||
        tab.refreshRequest !== request ||
        (automatic && !tab.autoRefresh) ||
        (!automatic && request <= tab.refreshSettled) ||
        state.activeTabId !== tabId
      )
        return;
      tab.snapshot =
        snapshot.path === tab.path
          ? snapshot
          : {
              state: "rejected",
              path: tab.path,
              text: "",
              size: 0,
              start: 0,
              version: "",
              omittedPrefix: false,
              message:
                "Canonical target changed; activate the original reference again to inspect the new target",
            };
      tab.refreshSettled = request;
    },
    logViewCaptured(
      state,
      action: PayloadAction<{ tabId: string; lifetime: string; view: LogPreviewView }>,
    ) {
      const tab = state.byId[action.payload.tabId];
      if (tab?.kind === "log-preview" && tab.lifetime === action.payload.lifetime)
        tab.view = action.payload.view;
    },

    /** Close a tab. If it was active, restore the previously-active tab. */
    tabClosed(state, action: PayloadAction<string>) {
      const tabId = action.payload;
      delete state.byId[tabId];
      delete state.markdownModeByTabId[tabId];
      delete state.editorViewStateByTabId[tabId];
      delete state.editRevisionByTabId[tabId];
      state.order = state.order.filter((id) => id !== tabId);
      state.documentViewHistory = (state.documentViewHistory ?? []).filter((id) => id !== tabId);
      if (state.activeTabId === tabId) {
        const previous = state.previousActiveTabId;
        state.activeTabId =
          previous &&
          (state.byId[previous] ||
            previous === LIVE_COCKPIT_TAB_ID ||
            previous === EDITOR_EMPTY_TAB_ID)
            ? previous
            : ((state.documentViewHistory ?? []).find((id) =>
                isRecallEligible(state, state.byId[id]),
              ) ??
              state.order[state.order.length - 1] ??
              null);
        recordDocumentView(state, state.activeTabId);
      }
      state.previousActiveTabId = null;
    },

    /** Activate a tab by id (physical or virtual). */
    tabActivated(state, action: PayloadAction<string | null>) {
      state.activationRequestId = (state.activationRequestId ?? 0) + 1;
      if (state.activeTabId !== action.payload) {
        state.previousActiveTabId = state.activeTabId;
      }
      state.activeTabId = action.payload;
      recordDocumentView(state, action.payload);
    },

    /** Content updated by user keystrokes — marks tab dirty. Content lives in
     *  component-local useState; only the dirty flag needs to be in Redux. */
    tabContentDirtied(state, action: PayloadAction<{ tabId: string }>) {
      const tab = state.byId[action.payload.tabId];
      if (!tab || tab.isReadOnly) return;
      tab.isDirty = true;
      state.editRevisionByTabId[action.payload.tabId] =
        (state.editRevisionByTabId[action.payload.tabId] ?? 0) + 1;
    },

    /** Content loaded from disk (open, refresh). Sets both content and savedContent. */
    tabContentLoaded(state, action: PayloadAction<{ tabId: string; content: string }>) {
      const tab = state.byId[action.payload.tabId];
      if (!tab) return;
      tab.content = action.payload.content;
      tab.savedContent = action.payload.content;
      tab.isDirty = false;
    },

    /** Content saved to disk (autosave). Also snapshots tab.content so an inactive
     *  released editor can be reconstructed from Redux without losing edits. */
    tabContentSaved(
      state,
      action: PayloadAction<{ tabId: string; content: string; editRevision?: number }>,
    ) {
      const { tabId, content, editRevision } = action.payload;
      const tab = state.byId[tabId];
      if (!tab) return;
      const newerEdits =
        editRevision !== undefined && editRevision !== (state.editRevisionByTabId[tabId] ?? 0);
      tab.savedContent = content;
      // A save acknowledges its own buffer, not keystrokes typed during IO.
      // Keep those in Monaco (or the release snapshot), never copy them per-key into Redux.
      if (!newerEdits) tab.content = content;
      tab.isDirty = newerEdits;
    },

    /** Snapshot the active Monaco editor before it is released. This preserves
     *  dirty buffer text plus cursor/scroll state while the heavy editor DOM is
     *  unmounted. */
    tabEditorSnapshotCaptured(
      state,
      action: PayloadAction<{
        tabId: string;
        content: string;
        viewState: TabEditorViewState | null;
        recentPosition?: { path: string; position: RecentFilePosition };
      }>,
    ) {
      const tab = state.byId[action.payload.tabId];
      if (!tab) return;
      tab.content = action.payload.content;
      if (!tab.isReadOnly) {
        tab.isDirty = action.payload.content !== tab.savedContent;
      }
      if (action.payload.viewState) {
        state.editorViewStateByTabId[action.payload.tabId] = action.payload.viewState;
      } else {
        delete state.editorViewStateByTabId[action.payload.tabId];
      }
    },

    /** Per-tab markdown mode changed. Also remember by path so Cmd+E/close/reopen
     *  can restore the user's source/preview/split choice for markdown files. */
    tabMarkdownModeChanged(state, action: PayloadAction<{ tabId: string; mode: MarkdownMode }>) {
      state.markdownModeByTabId[action.payload.tabId] = action.payload.mode;
      const tab = state.byId[action.payload.tabId];
      if (tab?.isMarkdown) {
        state.markdownModeByPath[tab.path] = action.payload.mode;
      }
    },

    /** Global markdown mode changed (applies to new tabs). */
    globalMarkdownModeChanged(state, action: PayloadAction<MarkdownMode>) {
      state.globalMarkdownMode = action.payload;
    },

    /** Open a git diff tab. */
    gitDiffTabOpened(state, action: PayloadAction<{ path: string }>) {
      const { path } = action.payload;
      const tabId = buildTabId(path, "git-diff");
      if (state.byId[tabId]) {
        if (state.activeTabId !== tabId) {
          state.previousActiveTabId = state.activeTabId;
          state.activeTabId = tabId;
        }
        return;
      }
      const name = `${path.split("/").pop() ?? path} (diff)`;
      const tab: OpenTab = {
        id: tabId,
        path,
        name,
        content: "",
        savedContent: "",
        isDirty: false,
        language: inferLanguage(path),
        isMarkdown: false,
        isImage: false,
        imageUrl: null,
        isReadOnly: true,
        kind: "git-diff",
      };
      state.order.push(tabId);
      state.byId[tabId] = tab;
      state.previousActiveTabId = state.activeTabId;
      state.activeTabId = tabId;
    },

    /** Open an agent diff tab. */
    agentDiffTabOpened(state, action: PayloadAction<{ path: string; edits: EditRecord[] }>) {
      const { path, edits } = action.payload;
      const tabId = `agent-diff:${path}`;
      const name = `${path.split("/").pop() ?? path} diff`;
      const tab: AgentDiffTab = {
        id: tabId,
        path,
        name,
        content: "",
        savedContent: "",
        isDirty: false,
        language: inferLanguage(path),
        isMarkdown: false,
        isImage: false,
        imageUrl: null,
        isReadOnly: true,
        kind: "agent-diff",
        agentDiffEdits: edits,
        agentDiffSelectedIndex: canShowAllEdits(edits) ? "total" : Math.max(0, edits.length - 1),
        agentDiffWindowStart: initialWindowStart(edits.length),
      };
      if (!state.byId[tabId]) state.order.push(tabId);
      state.byId[tabId] = tab;
      state.previousActiveTabId = state.activeTabId;
      state.activeTabId = tabId;
    },

    /** Update agent diff tab window state. */
    agentDiffTabUpdated(
      state,
      action: PayloadAction<{
        tabId: string;
        patch: Partial<Pick<AgentDiffTab, "agentDiffSelectedIndex" | "agentDiffWindowStart">>;
      }>,
    ) {
      const tab = state.byId[action.payload.tabId];
      if (!tab || tab.kind !== "agent-diff") return;
      Object.assign(tab, action.payload.patch);
    },

    /** User-confirmed disk removal preserves even in-flight-save buffers for recovery. */
    worktreeBuffersRetained(state, action: PayloadAction<string>) {
      for (const tab of Object.values(state.byId)) {
        if (tab.path === action.payload || tab.path.startsWith(`${action.payload}/`)) {
          tab.isReadOnly = true;
          // Disk no longer holds this buffer. Protect it from refresh and late save ACKs.
          tab.isDirty = true;
          state.editRevisionByTabId[tab.id] = (state.editRevisionByTabId[tab.id] ?? 0) + 1;
        }
      }
    },

    /** Refresh all clean tabs from disk (bulk operation). */
    tabsRefreshedFromDisk(state, action: PayloadAction<OpenTab[]>) {
      for (const tab of action.payload) {
        if (state.byId[tab.id]) {
          state.byId[tab.id] = tab;
        }
      }
    },
  },
  extraReducers: (builder) => {
    // React only to authoritative workspace facts for our own recall cleanup.
    // Action types avoid a reverse editor -> workspace feature dependency.
    builder.addMatcher(
      (action): action is PayloadAction<WorkspaceSummary> =>
        action.type === "workspace/workspaceLoaded" || action.type === "workspace/summaryRefreshed",
      scopeDocumentHistory,
    );
  },
});

export const {
  tabOpened,
  editorOpened: userOpenEditor,
  logPreviewOpened,
  logAutoRefreshChanged,
  logRefreshRequested,
  logRefreshCancelled,
  logSnapshotReceived,
  logViewCaptured,
  tabClosed: userTabClosed,
  tabActivated: userTabActivated,
  tabContentDirtied,
  tabContentLoaded,
  tabContentSaved,
  tabEditorSnapshotCaptured,
  tabMarkdownModeChanged,
  gitDiffTabOpened,
  agentDiffTabOpened,
  agentDiffTabUpdated,
  tabsRefreshedFromDisk,
  worktreeBuffersRetained,
} = tabsSlice.actions;
