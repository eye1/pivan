import { createSlice, type Dispatch, type PayloadAction } from "@reduxjs/toolkit";
import type { RootState } from "../../../store/store";
import type { LogTailSnapshot, LogPreviewView } from "../../../shared/logTail";
import type {
  MarkdownMode,
  OpenTab,
  TabEditorViewState,
  RecentFilePosition,
} from "../../../shared/editorTabs";
import type { WorkspaceSummary } from "../../../types";
import { EDITOR_EMPTY_TAB_ID, LIVE_COCKPIT_TAB_ID } from "../../../shared/editorTabs";
import { buildTabId } from "../../../parsers/path-helpers";
import { inferLanguage } from "../../../parsers/path-helpers";

interface TabsState {
  byId: Record<string, OpenTab>;
  order: string[];
  activeTabId: string | null;
  previousActiveTabId: string | null;
  activationRequestId: number;
  focusIntentGeneration: number;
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
  focusIntentGeneration: 0,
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

function supersedeLaunchFocus(state: TabsState) {
  state.focusIntentGeneration = (state.focusIntentGeneration ?? 0) + 1;
}

function activateTab(state: TabsState, tabId: string | null) {
  state.activationRequestId = (state.activationRequestId ?? 0) + 1;
  if (state.activeTabId !== tabId) state.previousActiveTabId = state.activeTabId;
  state.activeTabId = tabId;
  recordDocumentView(state, tabId);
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
    tabOpened(state, action: PayloadAction<OpenTab>) {
      supersedeLaunchFocus(state);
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

    fileReopenRequested(state) {
      supersedeLaunchFocus(state);
    },

    editorOpened(state) {
      supersedeLaunchFocus(state);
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
      supersedeLaunchFocus(state);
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

    tabClosed(state, action: PayloadAction<string>) {
      const tabId = action.payload;
      delete state.byId[tabId];
      delete state.markdownModeByTabId[tabId];
      delete state.editorViewStateByTabId[tabId];
      delete state.editRevisionByTabId[tabId];
      state.order = state.order.filter((id) => id !== tabId);
      state.documentViewHistory = (state.documentViewHistory ?? []).filter((id) => id !== tabId);
      if (state.activeTabId === tabId) {
        supersedeLaunchFocus(state);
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

    tabActivated(state, action: PayloadAction<string | null>) {
      supersedeLaunchFocus(state);
      activateTab(state, action.payload);
    },
    userNavigated: supersedeLaunchFocus,
    sessionLaunchFocusRequested: supersedeLaunchFocus,
    userSessionCockpitActivated(state) {
      activateTab(state, LIVE_COCKPIT_TAB_ID);
    },

    tabContentDirtied(state, action: PayloadAction<{ tabId: string }>) {
      const tab = state.byId[action.payload.tabId];
      if (!tab || tab.isReadOnly) return;
      tab.isDirty = true;
      state.editRevisionByTabId[action.payload.tabId] =
        (state.editRevisionByTabId[action.payload.tabId] ?? 0) + 1;
    },

    tabContentLoaded(state, action: PayloadAction<{ tabId: string; content: string }>) {
      const tab = state.byId[action.payload.tabId];
      if (!tab) return;
      tab.content = action.payload.content;
      tab.savedContent = action.payload.content;
      tab.isDirty = false;
    },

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
      if (!newerEdits) tab.content = content;
      tab.isDirty = newerEdits;
    },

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

    tabMarkdownModeChanged(state, action: PayloadAction<{ tabId: string; mode: MarkdownMode }>) {
      state.markdownModeByTabId[action.payload.tabId] = action.payload.mode;
      const tab = state.byId[action.payload.tabId];
      if (tab?.isMarkdown) {
        state.markdownModeByPath[tab.path] = action.payload.mode;
      }
    },

    globalMarkdownModeChanged(state, action: PayloadAction<MarkdownMode>) {
      state.globalMarkdownMode = action.payload;
    },

    gitDiffTabOpened(state, action: PayloadAction<{ path: string }>) {
      supersedeLaunchFocus(state);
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

    worktreeBuffersRetained(state, action: PayloadAction<string>) {
      for (const tab of Object.values(state.byId)) {
        if (tab.path === action.payload || tab.path.startsWith(`${action.payload}/`)) {
          tab.isReadOnly = true;
          tab.isDirty = true;
          state.editRevisionByTabId[tab.id] = (state.editRevisionByTabId[tab.id] ?? 0) + 1;
        }
      }
    },

    tabsRefreshedFromDisk(state, action: PayloadAction<OpenTab[]>) {
      for (const tab of action.payload) {
        if (state.byId[tab.id]) {
          state.byId[tab.id] = tab;
        }
      }
    },
  },
  extraReducers: (builder) => {
    builder.addMatcher(
      (action): action is PayloadAction<WorkspaceSummary> =>
        action.type === "workspace/workspaceLoaded" || action.type === "workspace/summaryRefreshed",
      scopeDocumentHistory,
    );
  },
});

export const {
  tabOpened,
  fileReopenRequested,
  editorOpened: userOpenEditor,
  logPreviewOpened,
  logAutoRefreshChanged,
  logRefreshRequested,
  logRefreshCancelled,
  logSnapshotReceived,
  logViewCaptured,
  tabClosed: userTabClosed,
  tabActivated: userTabActivated,
  userNavigated,
  userSessionCockpitActivated,
  tabContentDirtied,
  tabContentLoaded,
  tabContentSaved,
  tabEditorSnapshotCaptured,
  tabMarkdownModeChanged,
  gitDiffTabOpened,
  tabsRefreshedFromDisk,
  worktreeBuffersRetained,
} = tabsSlice.actions;

export function captureSessionLaunchFocus(
  dispatch: Dispatch,
  getState: () => Pick<RootState, "tabs" | "workspace">,
): () => boolean {
  dispatch(tabsSlice.actions.sessionLaunchFocusRequested());
  const { tabs, workspace } = getState();
  const generation = tabs.focusIntentGeneration;
  const root = workspace.summary?.root;
  return () => {
    const current = getState();
    return (
      current.tabs.focusIntentGeneration === generation && current.workspace.summary?.root === root
    );
  };
}
