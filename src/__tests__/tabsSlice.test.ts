import { describe, expect, it } from "vitest";
import {
  tabsSlice,
  tabOpened,
  tabEditorSnapshotCaptured,
  tabContentSaved,
  userTabClosed,
} from "../store/slices/tabsSlice";
import type { OpenTab, TabEditorViewState } from "../types";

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
