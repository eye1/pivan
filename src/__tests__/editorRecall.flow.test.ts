import { describe, expect, it } from "vitest";
import { createTestStore } from "./factories/store";
import { makeProjectFileTab, makeWorkspaceSummary } from "./factories/index";
import { userOpenEditor, userOpenCockpit } from "../features/editor/commands";
import {
  tabsSlice,
  tabOpened,
  userTabActivated,
  userTabClosed,
  tabContentLoaded,
  tabsRefreshedFromDisk,
  gitDiffTabOpened,
  logPreviewOpened,
  logAutoRefreshChanged,
  logViewCaptured,
  logSnapshotReceived,
  tabMarkdownModeChanged,
  tabEditorSnapshotCaptured,
} from "../features/editor/state/tabsSlice";
import { selectActiveTab } from "../features/editor/state/tabsSelectors";
import { workspaceLoaded, summaryRefreshed } from "../features/workspace/state/workspaceSlice";
import { EDITOR_EMPTY_TAB_ID, LIVE_COCKPIT_TAB_ID } from "../shared/editorTabs";
import type { TabEditorViewState } from "../shared/editorTabs";

function setup() {
  const store = createTestStore();
  store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/ws" })));
  return store;
}
const a = makeProjectFileTab({ id: "a", path: "/ws/a.md", isMarkdown: true });
const b = makeProjectFileTab({
  id: "b",
  path: "/external/source/b.ts",
  sourceCheckout: "/external/source",
});

function openExcluded(store: ReturnType<typeof setup>) {
  store.dispatch(userTabActivated(LIVE_COCKPIT_TAB_ID));
  store.dispatch(gitDiffTabOpened({ path: "/ws/a.md" }));
}

function openLog(store: ReturnType<typeof setup>, path = "/ws/tool.log") {
  store.dispatch(
    logPreviewOpened({
      workspace: "/ws",
      lifetime: "log-1",
      snapshot: {
        state: "ready",
        path,
        text: "log",
        size: 3,
        start: 0,
        version: "1",
        omittedPrefix: false,
        message: null,
      },
    }),
  );
  return store.getState().tabs.activeTabId!;
}

describe("Editor document/log return intent", () => {
  it("follows explicit revisit MRU, not insertion order or generic previous-tab state", async () => {
    const store = setup();
    store.dispatch(tabOpened(a));
    store.dispatch(tabOpened(b));
    store.dispatch(userTabActivated(a.id));
    await store.dispatch(userOpenCockpit());
    openExcluded(store);
    expect(store.getState().tabs.previousActiveTabId).not.toBe(a.id);
    store.dispatch(userOpenEditor());
    expect(selectActiveTab(store.getState())).toBe(store.getState().tabs.byId[a.id]);
    const firstRequest = store.getState().tabs.activationRequestId;
    store.dispatch(userOpenEditor());
    expect(store.getState().tabs.activeTabId).toBe(a.id);
    expect(store.getState().tabs.activationRequestId).toBe(firstRequest + 1);
    expect(store.getState().tabs.documentViewHistory).toEqual([a.id, b.id]);
    expect(store.getState().tabs.order.slice(0, 2)).toEqual([a.id, b.id]);
  });

  it("opens Cockpit explicitly without toggling back to the file on repeat", async () => {
    const store = setup();
    store.dispatch(tabOpened(a));
    for (let visit = 0; visit < 2; visit += 1) {
      await store.dispatch(userOpenCockpit());
      expect(selectActiveTab(store.getState())?.id).toBe(LIVE_COCKPIT_TAB_ID);
      expect(store.getState().uiPrefs.cockpitVisible).toBe(true);
      expect(store.getState().tabs.documentViewHistory).toEqual([a.id]);
    }
  });

  it("ignores content/save snapshots, background refresh and selector reads", () => {
    const store = setup();
    store.dispatch(tabOpened(a));
    store.dispatch(tabOpened(b));
    store.dispatch(userTabActivated(a.id));
    const viewOrder = store.getState().tabs.documentViewHistory;
    store.dispatch(tabContentLoaded({ tabId: b.id, content: "background update" }));
    store.dispatch(tabsRefreshedFromDisk([{ ...b, content: "refresh" }]));
    store.dispatch(
      tabEditorSnapshotCaptured({ tabId: b.id, content: "snapshot", viewState: null }),
    );
    selectActiveTab(store.getState());
    expect(store.getState().tabs.documentViewHistory).toBe(viewOrder);
    store.dispatch(userTabActivated("missing"));
    store.dispatch(userOpenEditor());
    expect(store.getState().tabs.activeTabId).toBe(a.id);
  });

  it("prunes closed files and skips missing/ineligible history IDs without reopening", () => {
    let state = tabsSlice.reducer(undefined, tabOpened(a));
    state = tabsSlice.reducer(state, tabOpened(b));
    state = tabsSlice.reducer(state, userTabActivated(a.id));
    state = tabsSlice.reducer(state, userTabActivated(LIVE_COCKPIT_TAB_ID));
    state = tabsSlice.reducer(state, userTabClosed(a.id));
    state = tabsSlice.reducer(
      {
        ...state,
        documentViewHistory: ["missing", LIVE_COCKPIT_TAB_ID, ...state.documentViewHistory],
      },
      userOpenEditor(),
    );
    expect(state.activeTabId).toBe(b.id);
    expect(state.byId[a.id]).toBeUndefined();
    state = tabsSlice.reducer(state, userTabClosed(b.id));
    state = tabsSlice.reducer(state, userOpenEditor());
    expect(state.activeTabId).toBe(EDITOR_EMPTY_TAB_ID);
    expect(state.order).toEqual([]);
  });

  it("shows explicit empty despite visible Cockpit, fresh startup and diff-only visits", async () => {
    const store = setup();
    await store.dispatch(userOpenCockpit());
    openExcluded(store);
    store.dispatch(userOpenEditor());
    expect(store.getState().tabs.activeTabId).toBe(EDITOR_EMPTY_TAB_ID);
    expect(store.getState().uiPrefs.cockpitVisible).toBe(true);
    expect(selectActiveTab(store.getState())).toBeNull();
    const fresh = setup();
    fresh.dispatch(userOpenEditor());
    expect(selectActiveTab(fresh.getState())).toBeNull();
    expect(fresh.getState().tabs.documentViewHistory).toEqual([]);
  });

  it("recalls log-only and mixed explicit visits while preserving log lifetime, settings and view", () => {
    const store = setup();
    const first = openLog(store);
    store.dispatch(userTabActivated(LIVE_COCKPIT_TAB_ID));
    store.dispatch(userOpenEditor());
    expect(store.getState().tabs.activeTabId).toBe(first);
    store.dispatch(logAutoRefreshChanged({ tabId: first, enabled: false }));
    store.dispatch(
      logViewCaptured({
        tabId: first,
        lifetime: "log-1",
        view: { scrollTop: 40, scrollLeft: 0, follow: false, anchorOffset: 0, withinLine: 4 },
      }),
    );
    const retained = store.getState().tabs.byId[first];
    store.dispatch(tabOpened(a));
    store.dispatch(userOpenEditor());
    expect(selectActiveTab(store.getState())).toEqual(a);
    const second = openLog(store, "/ws/second.log");
    store.dispatch(userTabActivated(first));
    openExcluded(store);
    store.dispatch(userOpenEditor());
    expect(selectActiveTab(store.getState())).toBe(retained);
    expect(store.getState().tabs.documentViewHistory).toEqual([first, second, a.id]);
    const request = store.getState().tabs.activationRequestId;
    store.dispatch(userOpenEditor());
    expect(store.getState().tabs.activationRequestId).toBe(request + 1);
    expect(selectActiveTab(store.getState())).toBe(retained);
    store.dispatch(userTabClosed(first));
    store.dispatch(userOpenEditor());
    expect(store.getState().tabs.activeTabId).toBe(second);
    store.dispatch(userTabClosed(second));
    store.dispatch(userOpenEditor());
    expect(store.getState().tabs.activeTabId).toBe(a.id);
    store.dispatch(userTabClosed(a.id));
    store.dispatch(userOpenEditor());
    expect(store.getState().tabs.activeTabId).toBe(EDITOR_EMPTY_TAB_ID);
  });

  it("uses viewed order for close fallback when the previous tab is gone", () => {
    const store = setup();
    const log = openLog(store);
    store.dispatch(tabOpened(b));
    store.dispatch(userTabActivated(log));
    store.dispatch(tabOpened(a));
    store.dispatch(gitDiffTabOpened({ path: "/ws/change.ts" }));
    const diff = store.getState().tabs.activeTabId!;
    store.dispatch(userTabActivated(a.id));
    store.dispatch(userTabClosed(diff));
    store.dispatch(userTabClosed(a.id));
    expect(store.getState().tabs.activeTabId).toBe(log);
    store.dispatch(userOpenEditor());
    expect(store.getState().tabs.activeTabId).toBe(log);
    expect(store.getState().tabs.documentViewHistory).toEqual([log, b.id]);
  });

  it("does not promote passive log snapshots or foreign-workspace log activation", () => {
    const store = setup();
    const log = openLog(store);
    store.dispatch(tabOpened(a));
    const history = store.getState().tabs.documentViewHistory;
    store.dispatch(
      logSnapshotReceived({
        tabId: log,
        lifetime: "log-1",
        request: 0,
        automatic: true,
        snapshot: {
          state: "ready",
          path: "/ws/tool.log",
          text: "new",
          size: 3,
          start: 0,
          version: "2",
          omittedPrefix: false,
          message: null,
        },
      }),
    );
    expect(store.getState().tabs.documentViewHistory).toBe(history);
    store.dispatch(userTabActivated(log));
    const active = store.getState().tabs.activeTabId;
    store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/other" })));
    expect(store.getState().tabs.activeTabId).toBe(active);
    store.dispatch(userTabActivated(log));
    store.dispatch(userOpenEditor());
    expect(store.getState().tabs.activeTabId).toBe(EDITOR_EMPTY_TAB_ID);
    expect(store.getState().tabs.byId[log]?.kind).toBe("log-preview");
    store.dispatch(tabOpened(b));
    store.dispatch(userTabActivated(log));
    store.dispatch(userOpenEditor());
    expect(store.getState().tabs.activeTabId).toBe(b.id);
  });

  it("includes readonly task artifacts and images by kind without changing permissions", () => {
    const store = setup();
    const artifact = { ...a, id: "artifact", kind: "task-artifact" as const, isReadOnly: true };
    const image = {
      ...b,
      id: "image",
      isImage: true,
      isReadOnly: true,
      imageUrl: "data:image/png;base64,abc",
    };
    store.dispatch(tabOpened(artifact));
    store.dispatch(tabOpened(image));
    openExcluded(store);
    store.dispatch(userOpenEditor());
    expect(selectActiveTab(store.getState())).toEqual(image);
    store.dispatch(userTabClosed(image.id));
    store.dispatch(userOpenEditor());
    expect(selectActiveTab(store.getState())).toEqual(artifact);
  });

  it("invalidates only recall on authoritative root change, including external Sources paths", () => {
    const store = setup();
    store.dispatch(tabOpened(b));
    store.dispatch(summaryRefreshed(makeWorkspaceSummary({ root: "/ws" })));
    expect(store.getState().tabs.documentViewHistory).toEqual([b.id]);
    const active = store.getState().tabs.activeTabId;
    store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/other" })));
    expect(store.getState().tabs.activeTabId).toBe(active);
    store.dispatch(userOpenEditor());
    expect(selectActiveTab(store.getState())).toBeNull();
    store.dispatch(userTabActivated(b.id));
    store.dispatch(userOpenEditor());
    expect(selectActiveTab(store.getState())?.id).toBe(b.id);
    store.dispatch(summaryRefreshed(makeWorkspaceSummary({ root: "/third" })));
    store.dispatch(userOpenEditor());
    expect(selectActiveTab(store.getState())).toBeNull();
    expect(store.getState().tabs.byId[b.id]).toEqual(b);
  });

  it("restores existing mode, dirty snapshot and cursor/selection/scroll without IO", () => {
    const store = setup();
    const view: TabEditorViewState = {
      position: { lineNumber: 2, column: 5 },
      selection: {
        selectionStartLineNumber: 2,
        selectionStartColumn: 1,
        positionLineNumber: 2,
        positionColumn: 5,
      },
      scrollTop: 120,
      scrollLeft: 8,
      markdownPreviewScrollTop: 240,
      markdownPreviewScrollLeft: 4,
      monacoViewState: { cursorState: [] },
    };
    store.dispatch(tabOpened(a));
    store.dispatch(tabMarkdownModeChanged({ tabId: a.id, mode: "preview" }));
    store.dispatch(
      tabEditorSnapshotCaptured({ tabId: a.id, content: "unsaved buffer", viewState: view }),
    );
    const tab = store.getState().tabs.byId[a.id];
    openLog(store);
    store.dispatch(userTabActivated(a.id));
    store.dispatch(userTabActivated(LIVE_COCKPIT_TAB_ID));
    store.dispatch(userOpenEditor());
    expect(selectActiveTab(store.getState())).toBe(tab);
    expect(tab.isDirty).toBe(true);
    expect(store.getState().tabs.markdownModeByTabId[a.id]).toBe("preview");
    expect(store.getState().tabs.editorViewStateByTabId[a.id]).toEqual(view);
  });
});
