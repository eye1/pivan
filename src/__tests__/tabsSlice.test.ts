import { describe, expect, it } from "vitest";
import {
  tabsSlice,
  tabOpened,
  tabEditorSnapshotCaptured,
  tabContentSaved,
  tabContentLoaded,
  tabContentDirtied,
  tabMarkdownModeChanged,
  gitDiffTabOpened,
  agentDiffTabOpened,
  agentDiffTabUpdated,
  tabsRefreshedFromDisk,
  worktreeBuffersRetained,
  userTabActivated,
  userTabClosed,
} from "../features/editor/state/tabsSlice";
import type { OpenTab, TabEditorViewState } from "../shared/editorTabs";
import type { EditRecord } from "../shared/cockpitFacts";

function makeTab(overrides: Partial<OpenTab> = {}): OpenTab {
  return {
    id: "project:/ws/file.ts",
    path: "/ws/file.ts",
    name: "file.ts",
    content: "old",
    savedContent: "old",
    isDirty: false,
    language: "typescript",
    isMarkdown: false,
    isImage: false,
    imageUrl: null,
    isReadOnly: false,
    kind: "project-file",
    ...overrides,
  } as OpenTab;
}

const viewState: TabEditorViewState = {
  position: { lineNumber: 3, column: 4 },
  selection: {
    selectionStartLineNumber: 3,
    selectionStartColumn: 1,
    positionLineNumber: 3,
    positionColumn: 4,
  },
  scrollTop: 120,
  scrollLeft: 8,
  markdownPreviewScrollTop: 320,
  markdownPreviewScrollLeft: 4,
  monacoViewState: { cursorState: [{ position: { lineNumber: 3, column: 4 } }] },
};

describe("tabsSlice — editor snapshots", () => {
  it("retains removed buffers against late save ACKs without touching unrelated tabs", () => {
    const tab = makeTab({ isDirty: true, content: "unsaved recovery" });
    let state = tabsSlice.reducer(undefined, tabOpened(tab));
    state = tabsSlice.reducer(
      state,
      tabOpened(makeTab({ id: "other", path: "/elsewhere/file.ts" })),
    );
    const active = state.activeTabId;
    state = tabsSlice.reducer(state, worktreeBuffersRetained("/ws"));
    state = tabsSlice.reducer(
      state,
      tabContentSaved({ tabId: tab.id, content: "older pending save", editRevision: 0 }),
    );
    expect(state.byId[tab.id]).toMatchObject({
      content: "unsaved recovery",
      isDirty: true,
      isReadOnly: true,
    });
    expect(state.byId.other.isReadOnly).toBe(false);
    expect(state.activeTabId).toBe(active);
    expect(state.order).toEqual([tab.id, "other"]);
  });
  it("captures inactive editor content and view state without marking saved", () => {
    let state = tabsSlice.reducer(undefined, tabOpened(makeTab()));

    state = tabsSlice.reducer(
      state,
      tabEditorSnapshotCaptured({
        tabId: "project:/ws/file.ts",
        content: "dirty buffer",
        viewState,
      }),
    );

    expect(state.byId["project:/ws/file.ts"]?.content).toBe("dirty buffer");
    expect(state.byId["project:/ws/file.ts"]?.savedContent).toBe("old");
    expect(state.byId["project:/ws/file.ts"]?.isDirty).toBe(true);
    expect(state.editorViewStateByTabId["project:/ws/file.ts"]).toEqual(viewState);
  });

  it("updates content on save so a released editor can reopen from Redux", () => {
    let state = tabsSlice.reducer(undefined, tabOpened(makeTab({ isDirty: true })));

    state = tabsSlice.reducer(
      state,
      tabContentSaved({ tabId: "project:/ws/file.ts", content: "saved buffer" }),
    );

    expect(state.byId["project:/ws/file.ts"]?.content).toBe("saved buffer");
    expect(state.byId["project:/ws/file.ts"]?.savedContent).toBe("saved buffer");
    expect(state.byId["project:/ws/file.ts"]?.isDirty).toBe(false);
  });

  it("drops captured view state when the tab closes", () => {
    let state = tabsSlice.reducer(undefined, tabOpened(makeTab()));
    state = tabsSlice.reducer(
      state,
      tabEditorSnapshotCaptured({
        tabId: "project:/ws/file.ts",
        content: "dirty buffer",
        viewState,
      }),
    );

    state = tabsSlice.reducer(state, userTabClosed("project:/ws/file.ts"));

    expect(state.byId["project:/ws/file.ts"]).toBeUndefined();
    expect(state.editorViewStateByTabId["project:/ws/file.ts"]).toBeUndefined();
  });
});

describe("tabsSlice — close and activation edge cases", () => {
  it("closes an inactive tab without changing the active tab", () => {
    let state = tabsSlice.reducer(
      undefined,
      tabOpened(makeTab({ id: "project:/a.ts", path: "/a.ts" })),
    );
    state = tabsSlice.reducer(state, tabOpened(makeTab({ id: "project:/b.ts", path: "/b.ts" })));

    state = tabsSlice.reducer(state, userTabClosed("project:/a.ts"));

    expect(state.order).toEqual(["project:/b.ts"]);
    expect(state.activeTabId).toBe("project:/b.ts");
    expect(state.previousActiveTabId).toBeNull();
  });

  it("closes the active tab and restores the previous active tab", () => {
    let state = tabsSlice.reducer(
      undefined,
      tabOpened(makeTab({ id: "project:/a.ts", path: "/a.ts" })),
    );
    state = tabsSlice.reducer(state, tabOpened(makeTab({ id: "project:/b.ts", path: "/b.ts" })));

    state = tabsSlice.reducer(state, userTabClosed("project:/b.ts"));

    expect(state.activeTabId).toBe("project:/a.ts");
    expect(state.previousActiveTabId).toBeNull();
  });

  it("falls back to the last ordered tab when previous active tab is unavailable", () => {
    let state = tabsSlice.reducer(
      undefined,
      tabOpened(makeTab({ id: "project:/a.ts", path: "/a.ts" })),
    );
    state = tabsSlice.reducer(state, tabOpened(makeTab({ id: "project:/b.ts", path: "/b.ts" })));
    state = tabsSlice.reducer(state, userTabActivated("project:/a.ts"));
    state = tabsSlice.reducer(state, userTabClosed("project:/b.ts"));

    state = tabsSlice.reducer(state, userTabClosed("project:/a.ts"));

    expect(state.activeTabId).toBeNull();
    expect(state.previousActiveTabId).toBeNull();
  });

  it("records repeated activation requests even when the active tab is unchanged", () => {
    let state = tabsSlice.reducer(
      undefined,
      tabOpened(makeTab({ id: "project:/a.ts", path: "/a.ts" })),
    );
    const initialRequestId = state.activationRequestId;

    state = tabsSlice.reducer(state, userTabActivated("project:/a.ts"));
    state = tabsSlice.reducer(state, userTabActivated("project:/a.ts"));

    expect(state.activeTabId).toBe("project:/a.ts");
    expect(state.activationRequestId).toBe(initialRequestId + 2);
  });

  it("closing a missing tab only clears stale previous-active state", () => {
    let state = tabsSlice.reducer(
      undefined,
      tabOpened(makeTab({ id: "project:/a.ts", path: "/a.ts" })),
    );
    state = tabsSlice.reducer(state, userTabActivated("project:/missing.ts"));

    state = tabsSlice.reducer(state, userTabClosed("project:/missing.ts"));

    expect(state.order).toEqual(["project:/a.ts"]);
    expect(state.activeTabId).toBe("project:/a.ts");
    expect(state.previousActiveTabId).toBeNull();
  });
});

describe("tabsSlice — markdown modes and content updates", () => {
  it("tracks per-tab and per-path markdown mode for markdown tabs only", () => {
    let state = tabsSlice.reducer(
      undefined,
      tabOpened(makeTab({ id: "project:/notes.md", path: "/notes.md", isMarkdown: true })),
    );
    state = tabsSlice.reducer(
      state,
      tabMarkdownModeChanged({ tabId: "project:/notes.md", mode: "preview" }),
    );
    state = tabsSlice.reducer(state, tabMarkdownModeChanged({ tabId: "missing", mode: "source" }));
    state = tabsSlice.reducer(
      state,
      tabOpened(makeTab({ id: "project:/code.ts", path: "/code.ts" })),
    );
    state = tabsSlice.reducer(
      state,
      tabMarkdownModeChanged({ tabId: "project:/code.ts", mode: "source" }),
    );

    expect(state.markdownModeByTabId["project:/notes.md"]).toBe("preview");
    expect(state.markdownModeByPath["/notes.md"]).toBe("preview");
    expect(state.markdownModeByTabId.missing).toBe("source");
    expect(state.markdownModeByPath["/code.ts"]).toBeUndefined();
  });

  it("updates global markdown mode and cleans per-tab mode on close", () => {
    let state = tabsSlice.reducer(
      undefined,
      tabOpened(makeTab({ id: "project:/notes.md", path: "/notes.md", isMarkdown: true })),
    );
    state = tabsSlice.reducer(state, tabsSlice.actions.globalMarkdownModeChanged("source"));
    state = tabsSlice.reducer(
      state,
      tabMarkdownModeChanged({ tabId: "project:/notes.md", mode: "preview" }),
    );

    state = tabsSlice.reducer(state, userTabClosed("project:/notes.md"));

    expect(state.globalMarkdownMode).toBe("source");
    expect(state.markdownModeByTabId["project:/notes.md"]).toBeUndefined();
    expect(state.markdownModeByPath["/notes.md"]).toBe("preview");
  });

  it("ignores dirty/load/save/snapshot updates for missing tabs and respects read-only snapshots", () => {
    let state = tabsSlice.reducer(
      undefined,
      tabOpened(makeTab({ isReadOnly: true, savedContent: "old" })),
    );

    state = tabsSlice.reducer(state, tabContentDirtied({ tabId: "missing" }));
    state = tabsSlice.reducer(state, tabContentLoaded({ tabId: "missing", content: "loaded" }));
    state = tabsSlice.reducer(state, tabContentSaved({ tabId: "missing", content: "saved" }));
    state = tabsSlice.reducer(
      state,
      tabEditorSnapshotCaptured({
        tabId: "project:/ws/file.ts",
        content: "changed",
        viewState: null,
      }),
    );

    expect(state.byId["project:/ws/file.ts"]?.content).toBe("changed");
    expect(state.byId["project:/ws/file.ts"]?.isDirty).toBe(false);
    expect(state.editorViewStateByTabId["project:/ws/file.ts"]).toBeUndefined();
  });

  it("refreshes only existing tabs from disk", () => {
    let state = tabsSlice.reducer(
      undefined,
      tabOpened(makeTab({ id: "project:/a.ts", path: "/a.ts" })),
    );

    state = tabsSlice.reducer(
      state,
      tabsRefreshedFromDisk([
        makeTab({ id: "project:/a.ts", path: "/a.ts", content: "fresh", savedContent: "fresh" }),
        makeTab({ id: "project:/b.ts", path: "/b.ts" }),
      ]),
    );

    expect(state.byId["project:/a.ts"]?.content).toBe("fresh");
    expect(state.byId["project:/b.ts"]).toBeUndefined();
  });
});

describe("tabsSlice — diff and message tabs", () => {
  const edit: EditRecord = { ts: 1, before: "old", after: "new" };

  it("opens and reactivates git diff tabs", () => {
    let state = tabsSlice.reducer(
      undefined,
      tabOpened(makeTab({ id: "project:/a.ts", path: "/a.ts" })),
    );
    state = tabsSlice.reducer(state, gitDiffTabOpened({ path: "/ws/src/file.ts" }));
    const tabId = "git-diff:/ws/src/file.ts";

    expect(state.byId[tabId]).toMatchObject({
      id: tabId,
      path: "/ws/src/file.ts",
      name: "file.ts (diff)",
      kind: "git-diff",
      isReadOnly: true,
      language: "typescript",
    });
    expect(state.activeTabId).toBe(tabId);

    const previousActiveBeforeSameTabOpen = state.previousActiveTabId;
    state = tabsSlice.reducer(state, gitDiffTabOpened({ path: "/ws/src/file.ts" }));
    expect(state.previousActiveTabId).toBe(previousActiveBeforeSameTabOpen);

    state = tabsSlice.reducer(state, userTabActivated("project:/a.ts"));
    state = tabsSlice.reducer(state, gitDiffTabOpened({ path: "/ws/src/file.ts" }));

    expect(state.order.filter((id) => id === tabId)).toHaveLength(1);
    expect(state.activeTabId).toBe(tabId);
    expect(state.previousActiveTabId).toBe("project:/a.ts");
  });

  it("opens agent diff tabs with total selection and updates only agent diff tabs", () => {
    let state = tabsSlice.reducer(
      undefined,
      tabOpened(makeTab({ id: "project:/a.ts", path: "/a.ts" })),
    );
    state = tabsSlice.reducer(
      state,
      agentDiffTabOpened({
        path: "/ws/a.ts",
        edits: [edit, { ...edit, ts: 2, before: "new", after: "newer" }],
      }),
    );
    const tabId = "agent-diff:/ws/a.ts";

    expect(state.byId[tabId]).toMatchObject({
      kind: "agent-diff",
      agentDiffEdits: [edit, { ...edit, ts: 2, before: "new", after: "newer" }],
      agentDiffSelectedIndex: "total",
      agentDiffWindowStart: 0,
    });

    state = tabsSlice.reducer(
      state,
      agentDiffTabUpdated({ tabId, patch: { agentDiffSelectedIndex: 1, agentDiffWindowStart: 1 } }),
    );
    state = tabsSlice.reducer(
      state,
      agentDiffTabUpdated({ tabId: "project:/a.ts", patch: { agentDiffSelectedIndex: 0 } }),
    );
    state = tabsSlice.reducer(
      state,
      agentDiffTabUpdated({ tabId: "missing", patch: { agentDiffWindowStart: 99 } }),
    );

    expect(state.byId[tabId]).toMatchObject({ agentDiffSelectedIndex: 1, agentDiffWindowStart: 1 });
    expect(state.byId["project:/a.ts"]).not.toHaveProperty("agentDiffSelectedIndex");
  });

  it("opens non-chainable agent diff tabs on the latest edit and replaces existing content", () => {
    let state = tabsSlice.reducer(
      undefined,
      agentDiffTabOpened({
        path: "/ws/non-chain.ts",
        edits: [
          { ts: 1, before: "a", after: "b" },
          { ts: 2, before: "x", after: "y" },
        ],
      }),
    );
    state = tabsSlice.reducer(
      state,
      agentDiffTabOpened({
        path: "/ws/non-chain.ts",
        edits: [
          { ts: 3, before: "m", after: "n" },
          { ts: 4, before: "p", after: "q" },
        ],
      }),
    );

    expect(state.order).toEqual(["agent-diff:/ws/non-chain.ts"]);
    expect(state.byId["agent-diff:/ws/non-chain.ts"]).toMatchObject({
      agentDiffSelectedIndex: 1,
      agentDiffEdits: [
        { ts: 3, before: "m", after: "n" },
        { ts: 4, before: "p", after: "q" },
      ],
    });
  });
});
