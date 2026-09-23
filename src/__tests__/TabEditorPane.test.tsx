import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent } from "@testing-library/react";
import { renderWithProviders } from "./test-utils";
import { createTestStore } from "./factories/store";
import { TabEditorPane } from "../features/editor/ui/TabEditorPane";
import { tabOpened } from "../features/editor/state/tabsSlice";
import type { OpenTab, TabEditorViewState } from "../shared/editorTabs";

const editorMock = vi.hoisted(() => ({
  current: null as null | {
    getValue: ReturnType<typeof vi.fn>;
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
    focus: ReturnType<typeof vi.fn>;
    onDidScrollChange: ReturnType<typeof vi.fn>;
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
    return <div data-testid="mock-monaco-editor" />;
  }
  return { default: MockEditor };
});

function makeEditor(overrides: Partial<NonNullable<typeof editorMock.current>> = {}) {
  return {
    getValue: vi.fn(() => "dirty buffer"),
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
    focus: vi.fn(),
    onDidScrollChange: vi.fn(() => ({ dispose: vi.fn() })),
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
