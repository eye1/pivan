import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent } from "@testing-library/react";
import { renderWithProviders } from "./test-utils";
import { createTestStore } from "./factories/store";
import { TabEditorPane } from "../features/editor/ui/TabEditorPane";
import { tabOpened, tabMarkdownModeChanged } from "../features/editor/state/tabsSlice";
import { userOpenEditor, userOpenCockpit } from "../features/editor/commands";
import {
  selectActiveTab,
  selectActiveTabEditorViewState,
} from "../features/editor/state/tabsSelectors";
import { useAppSelector } from "../store/hooks";
import { resolveTabMarkdownMode } from "../features/editor/domain/tabView";
import type { OpenTab, TabEditorViewState } from "../shared/editorTabs";
import { focusedNativeEditMenuTarget } from "../services/nativeEditMenu";
import { recentsSlice } from "../features/editor/state/recentsSlice";

const editorMock = vi.hoisted(() => ({ current: null as MockEditorHandle | null }));

const writeWorkspaceFileMock = vi.hoisted(() => vi.fn());

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: vi.fn(),
}));

vi.mock("../services/workspace", () => ({
  writeWorkspaceFile: writeWorkspaceFileMock,
  readWorkspaceFile: vi.fn(),
  readWorkspaceAssetDataUrl: vi.fn(),
  openWorkspacePathInDefaultApp: vi.fn(),
}));

vi.mock("../features/editor/ui/LocalMonacoEditor", () => {
  function MockEditor(props: {
    onMount?: (editor: NonNullable<typeof editorMock.current>) => void;
  }) {
    const { onMount } = props;
    React.useEffect(() => {
      if (editorMock.current && onMount) onMount(editorMock.current);
    }, [onMount]);
    return (
      <div className="monaco-editor" data-testid="mock-monaco-editor">
        <textarea />
      </div>
    );
  }
  return { default: MockEditor };
});

type MockEditorHandle = ReturnType<typeof baseEditor>;

function baseEditor() {
  return {
    getValue: vi.fn(() => "dirty buffer"),
    getDomNode: vi.fn(() => document.querySelector(".monaco-editor")),
    hasTextFocus: vi.fn(
      () => document.activeElement === document.querySelector(".monaco-editor textarea"),
    ),
    getModel: vi.fn(() => ({})),
    getPosition: vi.fn(() => ({ lineNumber: 5, column: 7 })),
    getSelection: vi.fn(() => ({
      selectionStartLineNumber: 5,
      selectionStartColumn: 2,
      positionLineNumber: 5,
      positionColumn: 7,
    })),
    getScrollTop: vi.fn(() => 240),
    getScrollLeft: vi.fn(() => 12),
    setSelection: vi.fn(),
    setPosition: vi.fn(),
    setScrollTop: vi.fn(),
    setScrollLeft: vi.fn(),
    setValue: vi.fn(),
    saveViewState: vi.fn(() => ({ cursorState: [{ position: { lineNumber: 5, column: 7 } }] })),
    restoreViewState: vi.fn(),
    layout: vi.fn(),
    focus: vi.fn(),
    onDidScrollChange: vi.fn((_listener: () => void) => ({ dispose: vi.fn() })),
    onDidChangeCursorPosition: vi.fn((_listener: () => void) => ({ dispose: vi.fn() })),
    trigger: vi.fn(),
  };
}

function makeEditor(overrides: Partial<MockEditorHandle> = {}): MockEditorHandle {
  return { ...baseEditor(), ...overrides };
}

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

function makeMarkdownTab(content = "# Title\n\nBody"): OpenTab {
  return makeTab({
    id: "project:/ws/readme.md",
    path: "/ws/readme.md",
    name: "readme.md",
    language: "markdown",
    isMarkdown: true,
    content,
    savedContent: content,
  });
}

function openTabStore(tab: OpenTab) {
  const store = createTestStore();
  store.dispatch(tabOpened(tab));
  return store;
}

function previewPane(container: HTMLElement) {
  return container.querySelector<HTMLDivElement>(".markdown-preview-wrapper")!;
}

function ActiveDocument() {
  const tab = useAppSelector(selectActiveTab);
  const view = useAppSelector(selectActiveTabEditorViewState);
  const modes = useAppSelector((state) => state.tabs.markdownModeByTabId);
  const pathModes = useAppSelector((state) => state.tabs.markdownModeByPath);
  if (!tab || (tab.kind !== "project-file" && tab.kind !== "task-artifact")) return null;
  return (
    <TabEditorPane
      key={tab.id}
      tab={tab}
      markdownMode={resolveTabMarkdownMode(tab, modes, pathModes)}
      viewState={view}
    />
  );
}

describe("TabEditorPane singleton lifecycle", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    editorMock.current = makeEditor();
    writeWorkspaceFileMock.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    editorMock.current = null;
  });

  it("restores recent cursor/scroll only initially and captures current metadata without reading draft text", () => {
    const tab = makeTab({ isReadOnly: true });
    const store = createTestStore();
    store.dispatch(
      recentsSlice.actions.recoveryIntentApplied([
        {
          path: tab.path,
          source: "project",
          position: { scrollTop: 1200, cursorLine: 43, cursorColumn: 3 },
        },
      ]),
    );
    store.dispatch(recentsSlice.actions.fileOpened({ path: tab.path, source: "project" }));
    store.dispatch(tabOpened(tab));
    const editor = makeEditor();
    editorMock.current = editor;
    const { unmount } = renderWithProviders(<TabEditorPane tab={tab} markdownMode="source" />, {
      store,
    });
    act(() => vi.advanceTimersByTime(400));
    expect(editor.setScrollTop).toHaveBeenCalledWith(1200);
    expect(editor.setPosition).toHaveBeenCalledWith({ lineNumber: 43, column: 3 });
    editor.setPosition.mockClear();
    editor.setScrollTop.mockClear();
    editor.getValue.mockClear();
    const scroll = editor.onDidScrollChange.mock.calls[0][0];
    const cursor = editor.onDidChangeCursorPosition.mock.calls[0][0];
    act(() => {
      scroll();
      cursor();
      scroll();
      vi.advanceTimersByTime(249);
    });
    expect(store.getState().recents.entries[0].position?.scrollTop).toBe(1200);
    act(() => vi.advanceTimersByTime(1));
    expect(store.getState().recents.entries[0].position).toEqual({
      scrollTop: 240,
      cursorLine: 5,
      cursorColumn: 7,
    });
    expect(editor.getValue).not.toHaveBeenCalled();
    expect(editor.setPosition).not.toHaveBeenCalled();
    expect(editor.setScrollTop).not.toHaveBeenCalled();
    unmount();
    const saved = store.getState().recents;
    act(() => {
      scroll();
      cursor();
      vi.advanceTimersByTime(500);
    });
    expect(store.getState().recents).toBe(saved);
    expect(editor.onDidScrollChange.mock.results[0].value.dispose).toHaveBeenCalledOnce();
    expect(editor.onDidChangeCursorPosition.mock.results[0].value.dispose).toHaveBeenCalledOnce();
    expect(writeWorkspaceFileMock).not.toHaveBeenCalled();
  });

  it("restores preview position on explicit mount and records subsequent real scroll without reopening or saving", () => {
    const tab = makeMarkdownTab("# Preview");
    const store = openTabStore(tab);
    store.dispatch(
      recentsSlice.actions.recoveryIntentApplied([
        {
          path: tab.path,
          source: "project",
          position: { scrollTop: 1200, cursorLine: 43, cursorColumn: 3 },
        },
      ]),
    );
    const { container } = renderWithProviders(<TabEditorPane tab={tab} markdownMode="preview" />, {
      store,
    });
    act(() => vi.advanceTimersByTime(1001));
    const preview = previewPane(container);
    expect(preview.scrollTop).toBe(1200);
    act(() => {
      preview.scrollTop = 1800;
      preview.scrollLeft = 13;
      fireEvent.scroll(preview);
      vi.advanceTimersByTime(20);
    });
    expect(store.getState().recents.entries[0].position).toEqual({
      scrollTop: 1800,
      cursorLine: 43,
      cursorColumn: 3,
    });
    expect(store.getState().tabs.editorViewStateByTabId[tab.id]).toMatchObject({
      markdownPreviewScrollTop: 1800,
      markdownPreviewScrollLeft: 13,
    });
    expect(writeWorkspaceFileMock).not.toHaveBeenCalled();
    expect(store.getState().tabs.order).toEqual([tab.id]);
  });

  it("delegates Select All to the focused live model, including readonly, and unregisters", () => {
    const tab = makeTab();
    const store = openTabStore(tab);
    const { unmount, rerender } = renderWithProviders(
      <TabEditorPane tab={tab} markdownMode="source" />,
      { store },
    );
    document.querySelector<HTMLTextAreaElement>(".monaco-editor textarea")!.focus();
    const target = focusedNativeEditMenuTarget()!;
    expect(target.availability()).toEqual({ selectAll: true });
    target.execute("selectAll");
    expect(editorMock.current!.trigger).toHaveBeenCalledExactlyOnceWith(
      "native-edit-menu",
      "editor.action.selectAll",
      null,
    );
    rerender(<TabEditorPane tab={{ ...tab, isReadOnly: true }} markdownMode="source" />);
    expect(focusedNativeEditMenuTarget()!.availability()).toEqual({ selectAll: true });
    unmount();
    expect(focusedNativeEditMenuTarget()).toBeNull();
  });

  it("reconciles a newly opened editor layout even without a prior view snapshot", () => {
    const tab = makeTab();
    const store = openTabStore(tab);
    renderWithProviders(<TabEditorPane tab={tab} markdownMode="source" />, { store });
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(editorMock.current!.layout).toHaveBeenCalled();
    expect(editorMock.current!.restoreViewState).not.toHaveBeenCalled();
  });

  it("roundtrips the real document pane through Cockpit and Editor with dirty text and native view snapshot", async () => {
    const tab = makeTab();
    const store = openTabStore(tab);
    const original = editorMock.current!;
    renderWithProviders(<ActiveDocument />, { store });
    await act(async () => {
      await store.dispatch(userOpenCockpit());
    });
    expect(store.getState().tabs.byId[tab.id].content).toBe("dirty buffer");
    const restored = makeEditor({ getValue: vi.fn(() => "dirty buffer") });
    editorMock.current = restored;
    act(() => {
      store.dispatch(userOpenEditor());
    });
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(restored.restoreViewState).toHaveBeenCalledWith(
      original.saveViewState.mock.results[0].value,
    );
    expect(restored.layout).toHaveBeenCalled();
    expect(restored.layout.mock.invocationCallOrder[0]).toBeLessThan(
      restored.restoreViewState.mock.invocationCallOrder[0],
    );
    expect(restored.setSelection).toHaveBeenCalledWith(original.getSelection.mock.results[0].value);
    expect(restored.setScrollTop).toHaveBeenCalledWith(240);
    expect(restored.setScrollLeft).toHaveBeenCalledWith(12);
    expect(store.getState().tabs.activeTabId).toBe(tab.id);
  });

  it("roundtrips real Markdown preview mode and scroll through Cockpit and Editor without save", async () => {
    const tab = makeMarkdownTab();
    const store = openTabStore(tab);
    store.dispatch(tabMarkdownModeChanged({ tabId: tab.id, mode: "preview" }));
    const { container } = renderWithProviders(<ActiveDocument />, { store });
    const preview = container.querySelector<HTMLElement>(".markdown-preview-wrapper")!;
    preview.scrollTop = 333;
    preview.scrollLeft = 11;
    await act(async () => {
      await store.dispatch(userOpenCockpit());
    });
    act(() => {
      store.dispatch(userOpenEditor());
    });
    act(() => {
      vi.advanceTimersByTime(100);
    });
    const restored = previewPane(container);
    expect(restored.scrollTop).toBe(333);
    expect(restored.scrollLeft).toBe(11);
    expect(store.getState().tabs.markdownModeByTabId[tab.id]).toBe("preview");
    expect(writeWorkspaceFileMock).not.toHaveBeenCalled();
  });

  it("captures dirty content and view state before the active editor unmounts", async () => {
    const tab = makeTab();
    const store = openTabStore(tab);

    const { unmount } = renderWithProviders(<TabEditorPane tab={tab} markdownMode="source" />, {
      store,
    });

    unmount();

    const state = store.getState();
    expect(state.tabs.byId[tab.id]?.content).toBe("dirty buffer");
    expect(state.tabs.byId[tab.id]?.isDirty).toBe(true);
    expect(state.tabs.editorViewStateByTabId[tab.id]).toEqual({
      position: { lineNumber: 5, column: 7 },
      selection: {
        selectionStartLineNumber: 5,
        selectionStartColumn: 2,
        positionLineNumber: 5,
        positionColumn: 7,
      },
      scrollTop: 240,
      scrollLeft: 12,
      markdownPreviewScrollTop: 0,
      markdownPreviewScrollLeft: 0,
      monacoViewState: { cursorState: [{ position: { lineNumber: 5, column: 7 } }] },
    });

    expect(writeWorkspaceFileMock).toHaveBeenCalledWith(tab.path, "dirty buffer");
  });

  it("renders HTML files in the normal Monaco editor without an iframe preview", () => {
    const tab = makeTab({
      id: "project:/ws/page.html",
      path: "/ws/page.html",
      name: "page.html",
      content: "<h1>Hello</h1>",
      savedContent: "<h1>Hello</h1>",
      language: "html",
    });
    const store = openTabStore(tab);

    const { container } = renderWithProviders(<TabEditorPane tab={tab} markdownMode="source" />, {
      store,
    });

    expect(container.querySelectorAll("[data-testid='mock-monaco-editor']")).toHaveLength(1);
    expect(container.querySelector(".html-preview-frame")).toBeNull();
    expect(container.querySelector(".html-preview-pane")).toBeNull();
  });

  it("does not let preview mode snapshots/autosave save an empty buffer after editor unmounts", () => {
    const tab = makeMarkdownTab();
    const markdownContent = tab.content;
    const store = openTabStore(tab);

    const editor = makeEditor({ getValue: vi.fn(() => markdownContent) });
    editorMock.current = editor;

    const { container, rerender } = renderWithProviders(
      <TabEditorPane tab={tab} markdownMode="source" />,
      { store },
    );

    rerender(<TabEditorPane tab={tab} markdownMode="preview" />);
    expect(store.getState().tabs.byId[tab.id]?.content).toBe(markdownContent);
    expect(writeWorkspaceFileMock).not.toHaveBeenCalledWith(tab.path, "");

    editor.getValue.mockReturnValue("");
    const preview = previewPane(container);
    preview.scrollTop = 333;
    fireEvent.scroll(preview);
    vi.runOnlyPendingTimers();

    expect(store.getState().tabs.byId[tab.id]?.content).toBe(markdownContent);
    expect(writeWorkspaceFileMock).not.toHaveBeenCalledWith(tab.path, "");
  });

  it("preserves an intentional all-content deletion when switching to markdown preview", () => {
    const tab = makeMarkdownTab();
    const store = openTabStore(tab);

    editorMock.current = makeEditor({ getValue: vi.fn(() => "") });

    const { rerender } = renderWithProviders(<TabEditorPane tab={tab} markdownMode="source" />, {
      store,
    });

    rerender(<TabEditorPane tab={tab} markdownMode="preview" />);

    expect(store.getState().tabs.byId[tab.id]?.content).toBe("");
    expect(writeWorkspaceFileMock).toHaveBeenCalledWith(tab.path, "");
  });

  it("does not fight preview scrolling after the initial restore", () => {
    const tab = makeMarkdownTab();
    const store = openTabStore(tab);
    store.dispatch(
      recentsSlice.actions.recoveryIntentApplied([
        {
          path: tab.path,
          source: "project",
          position: { scrollTop: 444, cursorLine: 1, cursorColumn: 1 },
        },
      ]),
    );
    const { container } = renderWithProviders(<TabEditorPane tab={tab} markdownMode="preview" />, {
      store,
    });
    act(() => vi.advanceTimersByTime(20));
    const preview = previewPane(container);
    expect(preview.scrollTop).toBe(444);
    preview.scrollTop = 250;
    fireEvent.scroll(preview);
    act(() => vi.advanceTimersByTime(1000));
    expect(preview.scrollTop).toBe(250);
    expect(store.getState().tabs.editorViewStateByTabId[tab.id]?.markdownPreviewScrollTop).toBe(
      250,
    );
  });

  it("captures and restores preview scroll across mode switches, including a pending scroll to the top", () => {
    const tab = makeMarkdownTab();
    const store = openTabStore(tab);
    editorMock.current = makeEditor({ getValue: vi.fn(() => tab.content) });
    const { container } = renderWithProviders(<ActiveDocument />, { store });
    function switchMode(mode: "source" | "preview") {
      act(() => store.dispatch(tabMarkdownModeChanged({ tabId: tab.id, mode })));
    }

    const initial = previewPane(container);
    initial.scrollTop = 444;
    initial.scrollLeft = 22;
    fireEvent.scroll(initial);
    switchMode("source");
    switchMode("preview");
    act(() => vi.advanceTimersByTime(20));
    const restored = previewPane(container);
    expect([restored.scrollTop, restored.scrollLeft]).toEqual([444, 22]);

    restored.scrollTop = 0;
    restored.scrollLeft = 0;
    fireEvent.scroll(restored);
    switchMode("source");
    switchMode("preview");
    act(() => vi.advanceTimersByTime(20));
    expect([previewPane(container).scrollTop, previewPane(container).scrollLeft]).toEqual([0, 0]);
    expect(store.getState().tabs.byId[tab.id].content).toBe(tab.content);
    expect(writeWorkspaceFileMock).not.toHaveBeenCalled();
  });

  it("restores selection and scroll position after mounting a reopened tab", () => {
    const tab = makeTab({ content: "saved buffer", savedContent: "saved buffer" });
    const viewState: TabEditorViewState = {
      position: { lineNumber: 8, column: 3 },
      selection: {
        selectionStartLineNumber: 8,
        selectionStartColumn: 1,
        positionLineNumber: 8,
        positionColumn: 3,
      },
      scrollTop: 420,
      scrollLeft: 16,
      markdownPreviewScrollTop: 0,
      markdownPreviewScrollLeft: 0,
      monacoViewState: { cursorState: [{ position: { lineNumber: 8, column: 3 } }] },
    };
    const store = openTabStore(tab);

    renderWithProviders(<TabEditorPane tab={tab} markdownMode="source" viewState={viewState} />, {
      store,
    });

    vi.runOnlyPendingTimers();

    expect(editorMock.current?.setSelection).toHaveBeenCalledWith(viewState.selection);
    expect(editorMock.current?.setScrollTop).toHaveBeenCalledWith(420);
    expect(editorMock.current?.setScrollLeft).toHaveBeenCalledWith(16);
  });
});
