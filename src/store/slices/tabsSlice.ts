import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { MarkdownMode, OpenTab, AgentDiffTab, EditRecord } from "../../types";
import { buildTabId } from "../../parsers/path-helpers";
import { inferLanguage } from "../../parsers/path-helpers";
import { initialWindowStart } from "../../lib/cockpit";

// Tabs slice — owns open tabs, active tab, markdown mode settings.
// Largest slice (~400 LOC). Editor content per-keystroke stays local (A4);
// only saved content lives here. Autosave dispatches `contentSaved` with
// full content. `contentLoaded` on open/refresh from disk.

interface TabsState {
  byId: Record<string, OpenTab>;
  order: string[];
  activeTabId: string | null;
  previousActiveTabId: string | null;
  markdownModeByTabId: Record<string, MarkdownMode>;
  globalMarkdownMode: MarkdownMode;
}

const initialState: TabsState = {
  byId: {},
  order: [],
  activeTabId: null,
  previousActiveTabId: null,
  markdownModeByTabId: {},
  globalMarkdownMode: "source",
};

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
    },

    /** Close a tab. If it was active, restore the previously-active tab. */
    tabClosed(state, action: PayloadAction<string>) {
      const tabId = action.payload;
      delete state.byId[tabId];
      state.order = state.order.filter((id) => id !== tabId);
      if (state.activeTabId === tabId) {
        state.activeTabId =
          state.previousActiveTabId ?? state.order[state.order.length - 1] ?? null;
      }
      state.previousActiveTabId = null;
    },

    /** Activate a tab by id (physical or virtual). */
    tabActivated(state, action: PayloadAction<string | null>) {
      if (state.activeTabId !== action.payload) {
        state.previousActiveTabId = state.activeTabId;
      }
      state.activeTabId = action.payload;
    },

    /** Content updated by user keystrokes — marks tab dirty. Content lives in
     *  component-local useState; only the dirty flag needs to be in Redux. */
    tabContentDirtied(state, action: PayloadAction<{ tabId: string }>) {
      const tab = state.byId[action.payload.tabId];
      if (!tab) return;
      tab.isDirty = true;
    },

    /** Content loaded from disk (open, refresh). Sets both content and savedContent. */
    tabContentLoaded(state, action: PayloadAction<{ tabId: string; content: string }>) {
      const tab = state.byId[action.payload.tabId];
      if (!tab) return;
      tab.content = action.payload.content;
      tab.savedContent = action.payload.content;
      tab.isDirty = false;
    },

    /** Content saved to disk (autosave). Sets only savedContent + isDirty — tab.content
     *  is already the same value (the user typed it in the editor). Not touching
     *  content prevents the content-sync useEffect from firing an unnecessary
     *  setValue() that would reset cursor position to top. */
    tabContentSaved(state, action: PayloadAction<{ tabId: string; content: string }>) {
      const tab = state.byId[action.payload.tabId];
      if (!tab) return;
      tab.savedContent = action.payload.content;
      tab.isDirty = false;
    },

    /** Per-tab markdown mode changed. */
    tabMarkdownModeChanged(state, action: PayloadAction<{ tabId: string; mode: MarkdownMode }>) {
      state.markdownModeByTabId[action.payload.tabId] = action.payload.mode;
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
        agentDiffSelectedIndex: edits.length > 1 ? "total" : 0,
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

    /** Refresh all clean tabs from disk (bulk operation). */
    tabsRefreshedFromDisk(state, action: PayloadAction<OpenTab[]>) {
      for (const tab of action.payload) {
        if (state.byId[tab.id]) {
          state.byId[tab.id] = tab;
        }
      }
    },
  },
});

export const {
  tabOpened,
  tabClosed: userTabClosed,
  tabActivated: userTabActivated,
  tabContentDirtied,
  tabContentLoaded,
  tabContentSaved,
  tabMarkdownModeChanged,
  gitDiffTabOpened,
  agentDiffTabOpened,
  agentDiffTabUpdated,
  tabsRefreshedFromDisk,
} = tabsSlice.actions;
