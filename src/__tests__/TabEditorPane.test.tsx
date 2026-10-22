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

const editorMock = vi.hoisted(() => ({
  current: null as null | {
    getValue: ReturnType<typeof vi.fn>;
    getDomNode: ReturnType<typeof vi.fn>;
    hasTextFocus: ReturnType<typeof vi.fn>;
    getModel: ReturnType<typeof vi.fn>;
    getPosition: ReturnType<typeof vi.fn>;
    getSelection: ReturnType<typeof vi.fn>;
    getScrollTop: ReturnType<typeof vi.fn>;
    getScrollLeft: ReturnType<typeof vi.fn>;
    setSelection: ReturnType<typeof vi.fn>;
    setPosition: ReturnType<typeof vi.fn>;
    setScrollTop: ReturnType<typeof vi.fn>;
    setScrollLeft: ReturnType<typeof vi.fn>;
    setValue: ReturnType<typeof vi.fn>;
    saveViewState: ReturnType<typeof vi.fn>;
    restoreViewState: ReturnType<typeof vi.fn>;
    layout: ReturnType<typeof vi.fn>;
    focus: ReturnType<typeof vi.fn>;
    onDidScrollChange: ReturnType<typeof vi.fn>;
    onDidChangeCursorPosition: ReturnType<typeof vi.fn>;
    getScrollHeight: ReturnType<typeof vi.fn>;
    getLayoutInfo: ReturnType<typeof vi.fn>;
    trigger: ReturnType<typeof vi.fn>;
  },
}));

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

vi.mock("@monaco-editor/react", () => {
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

function makeEditor(overrides: Partial<NonNullable<typeof editorMock.current>> = {}) {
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
    getScrollHeight: vi.fn(() => 1000),
    getLayoutInfo: vi.fn(() => ({ height: 500 })),
    trigger: vi.fn(),
    ...overrides,
  };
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
    const tab = makeTab({
      id: "project:/ws/readme.md",
      path: "/ws/readme.md",
      isMarkdown: true,
      language: "markdown",
      content: "# Preview",
      savedContent: "# Preview",
    });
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
    const { container } = renderWithProviders(<TabEditorPane tab={tab} markdownMode="preview" />, {
      store,
    });
    act(() => vi.advanceTimersByTime(1001));
    const preview = container.querySelector<HTMLDivElement>(".markdown-preview-wrapper")!;
    expect(preview.scrollTop).toBe(1200);
    act(() => {
      preview.scrollTop = 1800;
      fireEvent.scroll(preview);
      vi.advanceTimersByTime(20);
    });
    expect(store.getState().recents.entries[0].position).toEqual({
      scrollTop: 1800,
      cursorLine: 43,
      cursorColumn: 3,
    });
    expect(writeWorkspaceFileMock).not.toHaveBeenCalled();
    expect(store.getState().tabs.order).toEqual([tab.id]);
  });

  it("delegates Select All to the focused live model, including readonly, and unregisters", () => {
    const tab = makeTab();
    const store = createTestStore();
    store.dispatch(tabOpened(tab));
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
    const store = createTestStore();
    store.dispatch(tabOpened(tab));
    renderWithProviders(<TabEditorPane tab={tab} markdownMode="source" />, { store });
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(editorMock.current!.layout).toHaveBeenCalled();
    expect(editorMock.current!.restoreViewState).not.toHaveBeenCalled();
  });

  it("roundtrips the real document pane through Cockpit and Editor with dirty text and native view snapshot", async () => {
    const tab = makeTab();
    const store = createTestStore();
    store.dispatch(tabOpened(tab));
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
    const tab = makeTab({
      isMarkdown: true,
      language: "markdown",
      content: "# Title\\n\\nBody",
      savedContent: "# Title\\n\\nBody",
    });
    const store = createTestStore();
    store.dispatch(tabOpened(tab));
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
    const restored = container.querySelector<HTMLElement>(".markdown-preview-wrapper")!;
    expect(restored.scrollTop).toBe(333);
    expect(restored.scrollLeft).toBe(11);
    expect(store.getState().tabs.markdownModeByTabId[tab.id]).toBe("preview");
    expect(writeWorkspaceFileMock).not.toHaveBeenCalled();
  });

  it("captures dirty content and view state before the active editor unmounts", async () => {
    const tab = makeTab();
    const store = createTestStore();
    store.dispatch(tabOpened(tab));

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
    const store = createTestStore();
    store.dispatch(tabOpened(tab));

    const { container } = renderWithProviders(<TabEditorPane tab={tab} markdownMode="source" />, {
      store,
    });

    expect(container.querySelectorAll("[data-testid='mock-monaco-editor']")).toHaveLength(1);
    expect(container.querySelector(".html-preview-frame")).toBeNull();
    expect(container.querySelector(".html-preview-pane")).toBeNull();
  });

  it("does not let preview mode snapshots/autosave save an empty buffer after editor unmounts", () => {
    const markdownContent = "# Title\n\nBody";
    const tab = makeTab({
      id: "project:/ws/readme.md",
      path: "/ws/readme.md",
      name: "readme.md",
      content: markdownContent,
      savedContent: markdownContent,
      language: "markdown",
      isMarkdown: true,
    });
    const store = createTestStore();
    store.dispatch(tabOpened(tab));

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
    const preview = container.querySelector<HTMLElement>(".markdown-preview-wrapper");
    expect(preview).toBeTruthy();
    preview!.scrollTop = 333;
    fireEvent.scroll(preview!);
    vi.runOnlyPendingTimers();

    expect(store.getState().tabs.byId[tab.id]?.content).toBe(markdownContent);
    expect(writeWorkspaceFileMock).not.toHaveBeenCalledWith(tab.path, "");
  });

  it("preserves an intentional all-content deletion when switching to markdown preview", () => {
    const tab = makeTab({
      id: "project:/ws/readme.md",
      path: "/ws/readme.md",
      name: "readme.md",
      content: "# Title\n\nBody",
      savedContent: "# Title\n\nBody",
      language: "markdown",
      isMarkdown: true,
    });
    const store = createTestStore();
    store.dispatch(tabOpened(tab));

    editorMock.current = makeEditor({ getValue: vi.fn(() => "") });

    const { rerender } = renderWithProviders(<TabEditorPane tab={tab} markdownMode="source" />, {
      store,
    });

    rerender(<TabEditorPane tab={tab} markdownMode="preview" />);

    expect(store.getState().tabs.byId[tab.id]?.content).toBe("");
    expect(writeWorkspaceFileMock).toHaveBeenCalledWith(tab.path, "");
  });

  it("captures markdown preview scroll when preview mode unmounts without Monaco", () => {
    const tab = makeTab({
      id: "project:/ws/readme.md",
      path: "/ws/readme.md",
      name: "readme.md",
      content: "# Title\n\nBody",
      savedContent: "# Title\n\nBody",
      language: "markdown",
      isMarkdown: true,
    });
    const store = createTestStore();
    store.dispatch(tabOpened(tab));

    const { container, unmount } = renderWithProviders(
      <TabEditorPane tab={tab} markdownMode="preview" />,
      { store },
    );

    const preview = container.querySelector<HTMLElement>(".markdown-preview-wrapper");
    expect(preview).toBeTruthy();
    preview!.scrollTop = 333;
    preview!.scrollLeft = 11;

    unmount();

    expect(store.getState().tabs.editorViewStateByTabId[tab.id]).toEqual({
      position: null,
      selection: null,
      scrollTop: 0,
      scrollLeft: 0,
      markdownPreviewScrollTop: 333,
      markdownPreviewScrollLeft: 11,
      monacoViewState: null,
    });
    expect(writeWorkspaceFileMock).not.toHaveBeenCalled();
  });

  it("snapshots markdown preview scroll while preview mode remains active", () => {
    const tab = makeTab({
      id: "project:/ws/readme.md",
      path: "/ws/readme.md",
      name: "readme.md",
      content: "# Title\n\nBody",
      savedContent: "# Title\n\nBody",
      language: "markdown",
      isMarkdown: true,
    });
    const store = createTestStore();
    store.dispatch(tabOpened(tab));

    const { container } = renderWithProviders(<TabEditorPane tab={tab} markdownMode="preview" />, {
      store,
    });

    const preview = container.querySelector<HTMLElement>(".markdown-preview-wrapper");
    expect(preview).toBeTruthy();
    preview!.scrollTop = 555;
    preview!.scrollLeft = 13;
    fireEvent.scroll(preview!);
    vi.runOnlyPendingTimers();

    expect(store.getState().tabs.editorViewStateByTabId[tab.id]).toEqual({
      position: null,
      selection: null,
      scrollTop: 0,
      scrollLeft: 0,
      markdownPreviewScrollTop: 555,
      markdownPreviewScrollLeft: 13,
      monacoViewState: null,
    });
  });

  it("does not fight preview scrolling after the initial restore", () => {
    const tab = makeTab({
      id: "project:/ws/readme.md",
      path: "/ws/readme.md",
      name: "readme.md",
      content: "# Title\n\nBody",
      savedContent: "# Title\n\nBody",
      language: "markdown",
      isMarkdown: true,
    });
    const initialViewState: TabEditorViewState = {
      position: null,
      selection: null,
      scrollTop: 0,
      scrollLeft: 0,
      markdownPreviewScrollTop: 0,
      markdownPreviewScrollLeft: 0,
      monacoViewState: null,
    };
    const staleViewState: TabEditorViewState = {
      ...initialViewState,
      markdownPreviewScrollTop: 0,
    };
    const store = createTestStore();
    store.dispatch(tabOpened(tab));

    const { container, rerender } = renderWithProviders(
      <TabEditorPane tab={tab} markdownMode="preview" viewState={initialViewState} />,
      { store },
    );

    vi.runOnlyPendingTimers();
    const preview = container.querySelector<HTMLElement>(".markdown-preview-wrapper");
    expect(preview).toBeTruthy();
    preview!.scrollTop = 250;
    fireEvent.scroll(preview!);

    rerender(<TabEditorPane tab={tab} markdownMode="preview" viewState={staleViewState} />);
    vi.runOnlyPendingTimers();

    expect(preview?.scrollTop).toBe(250);
  });

  it("preserves an intentional preview scroll back to top", () => {
    const tab = makeTab({
      id: "project:/ws/readme.md",
      path: "/ws/readme.md",
      name: "readme.md",
      content: "# Title\n\nBody",
      savedContent: "# Title\n\nBody",
      language: "markdown",
      isMarkdown: true,
    });
    const viewState: TabEditorViewState = {
      position: null,
      selection: null,
      scrollTop: 0,
      scrollLeft: 0,
      markdownPreviewScrollTop: 777,
      markdownPreviewScrollLeft: 0,
      monacoViewState: null,
    };
    const store = createTestStore();
    store.dispatch(tabOpened(tab));

    const { container, unmount } = renderWithProviders(
      <TabEditorPane tab={tab} markdownMode="preview" viewState={viewState} />,
      { store },
    );

    vi.runOnlyPendingTimers();
    const preview = container.querySelector<HTMLElement>(".markdown-preview-wrapper");
    expect(preview?.scrollTop).toBe(777);
    preview!.scrollTop = 0;
    fireEvent.scroll(preview!);

    unmount();

    expect(store.getState().tabs.editorViewStateByTabId[tab.id]?.markdownPreviewScrollTop).toBe(0);
  });

  it("does not overwrite a live preview scroll snapshot with a reset zero during unmount", () => {
    const tab = makeTab({
      id: "project:/ws/readme.md",
      path: "/ws/readme.md",
      name: "readme.md",
      content: "# Title\n\nBody",
      savedContent: "# Title\n\nBody",
      language: "markdown",
      isMarkdown: true,
    });
    const viewState: TabEditorViewState = {
      position: null,
      selection: null,
      scrollTop: 0,
      scrollLeft: 0,
      markdownPreviewScrollTop: 777,
      markdownPreviewScrollLeft: 0,
      monacoViewState: null,
    };
    const store = createTestStore();
    store.dispatch(tabOpened(tab));

    const { container, unmount } = renderWithProviders(
      <TabEditorPane tab={tab} markdownMode="preview" viewState={viewState} />,
      { store },
    );

    vi.runOnlyPendingTimers();
    const preview = container.querySelector<HTMLElement>(".markdown-preview-wrapper");
    expect(preview?.scrollTop).toBe(777);
    preview!.scrollTop = 0;

    unmount();

    expect(store.getState().tabs.editorViewStateByTabId[tab.id]?.markdownPreviewScrollTop).toBe(
      777,
    );
  });

  it("restores markdown preview scroll after remounting preview mode", () => {
    const tab = makeTab({
      id: "project:/ws/readme.md",
      path: "/ws/readme.md",
      name: "readme.md",
      content: "# Title\n\nBody",
      savedContent: "# Title\n\nBody",
      language: "markdown",
      isMarkdown: true,
    });
    const viewState: TabEditorViewState = {
      position: null,
      selection: null,
      scrollTop: 0,
      scrollLeft: 0,
      markdownPreviewScrollTop: 444,
      markdownPreviewScrollLeft: 22,
      monacoViewState: null,
    };
    const store = createTestStore();
    store.dispatch(tabOpened(tab));

    const { container } = renderWithProviders(
      <TabEditorPane tab={tab} markdownMode="preview" viewState={viewState} />,
      { store },
    );

    vi.runOnlyPendingTimers();

    const preview = container.querySelector<HTMLElement>(".markdown-preview-wrapper");
    expect(preview?.scrollTop).toBe(444);
    expect(preview?.scrollLeft).toBe(22);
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
    const store = createTestStore();
    store.dispatch(tabOpened(tab));

    renderWithProviders(<TabEditorPane tab={tab} markdownMode="source" viewState={viewState} />, {
      store,
    });

    vi.runOnlyPendingTimers();

    expect(editorMock.current?.setSelection).toHaveBeenCalledWith(viewState.selection);
    expect(editorMock.current?.setScrollTop).toHaveBeenCalledWith(420);
    expect(editorMock.current?.setScrollLeft).toHaveBeenCalledWith(16);
  });
});
