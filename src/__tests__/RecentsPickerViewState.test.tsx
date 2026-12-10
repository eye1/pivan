import React from "react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { createTestStore } from "./factories/store";
import { installScrollIntoViewMock, renderWithProviders } from "./test-utils";
import { EditorArea } from "../surfaces/EditorArea";
import { useEditorKanban } from "../app/hooks/useEditorKanban";

function EditorAreaFixture() {
  return <EditorArea kanban={useEditorKanban(true)} />;
}
import { RecentsPickerModal } from "../features/editor/ui/RecentsPickerModal";
import {
  PiSessionShellContext,
  type PiSessionShellContextValue,
} from "../features/session-launch/hooks/usePiSessionShell";
import { fileOpened } from "../features/editor/state/recentsSlice";
import {
  tabMarkdownModeChanged,
  tabOpened,
  userTabActivated,
} from "../features/editor/state/tabsSlice";
import { userRecentsPickerShown } from "../store/slices/uiPrefsSlice";
import type { OpenTab } from "../shared/editorTabs";

const disk = vi.hoisted(() => new Map<string, string>());
const mountedEditors = vi.hoisted(
  () =>
    [] as Array<{
      defaultValue: string;
      setSelection: ReturnType<typeof vi.fn>;
      setPosition: ReturnType<typeof vi.fn>;
      setScrollTop: ReturnType<typeof vi.fn>;
      setScrollLeft: ReturnType<typeof vi.fn>;
    }>,
);

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: vi.fn(),
}));

vi.mock("../services/workspace", () => ({
  writeWorkspaceFile: vi.fn(async (path: string, content: string) => {
    disk.set(path, content);
  }),
  readWorkspaceFile: vi.fn(async (path: string) => {
    const content = disk.get(path);
    if (content === undefined) throw new Error(`Missing fixture file: ${path}`);
    return content;
  }),
  readWorkspaceAssetDataUrl: vi.fn(),
  openWorkspacePathInDefaultApp: vi.fn(),
  getMemorySnapshot: vi.fn(async () => null),
}));

vi.mock("@monaco-editor/react", () => {
  function MockEditor(props: { defaultValue?: string; onMount?: (editor: unknown) => void }) {
    const { defaultValue, onMount } = props;
    React.useEffect(() => {
      const editor = {
        getValue: vi.fn(() =>
          defaultValue?.includes("content A") ? "content A dirty via cmd-e" : defaultValue,
        ),
        getPosition: vi.fn(() => ({ lineNumber: 17, column: 9 })),
        getSelection: vi.fn(() => ({
          selectionStartLineNumber: 17,
          selectionStartColumn: 3,
          positionLineNumber: 17,
          positionColumn: 9,
        })),
        getScrollTop: vi.fn(() => 512),
        getScrollLeft: vi.fn(() => 24),
        setSelection: vi.fn(),
        setPosition: vi.fn(),
        setScrollTop: vi.fn(),
        setScrollLeft: vi.fn(),
        setValue: vi.fn(),
        saveViewState: vi.fn(() => ({
          cursorState: [{ position: { lineNumber: 17, column: 9 } }],
        })),
        restoreViewState: vi.fn(),
        focus: vi.fn(),
        onDidScrollChange: vi.fn(() => ({ dispose: vi.fn() })),
        getScrollHeight: vi.fn(() => 1000),
        getLayoutInfo: vi.fn(() => ({ height: 500 })),
        trigger: vi.fn(),
      };
      mountedEditors.push({
        defaultValue: defaultValue ?? "",
        setSelection: editor.setSelection,
        setPosition: editor.setPosition,
        setScrollTop: editor.setScrollTop,
        setScrollLeft: editor.setScrollLeft,
      });
      onMount?.(editor);
    }, [defaultValue, onMount]);
    return <div data-testid="mock-monaco-editor" data-default-value={defaultValue} />;
  }
  return { default: MockEditor };
});

const piSessionShellTestValue: PiSessionShellContextValue = {
  tabs: [],
  activePiSessionId: null,
  effectiveActivePiSessionId: null,
  activeTab: null,
  focusCounter: 0,
  canOpenPiSession: true,
  openPiSession: vi.fn(() => "pi-session-test"),
  selectPiSession: vi.fn(),
  setSessionListInteraction: vi.fn(),
  renamePiSession: vi.fn(),
  closePiSession: vi.fn(async () => undefined),
  registerHarnessHost: vi.fn(),
};

function makeTab(path: string, name: string, content: string, isMarkdown = false): OpenTab {
  return {
    id: `project:${path}`,
    path,
    name,
    content,
    savedContent: content,
    isDirty: false,
    language: isMarkdown ? "markdown" : "typescript",
    isMarkdown,
    isImage: false,
    imageUrl: null,
    isReadOnly: false,
    kind: "project-file",
  };
}

describe("Cmd+E recents tab switching preserves editor view state", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mountedEditors.length = 0;
    disk.clear();
    installScrollIntoViewMock();
  });

  it("snapshots cursor/scroll on recents switch and restores them when switching back", async () => {
    const tabA = makeTab("/tmp/t0118-cmd-e-a.ts", "t0118-cmd-e-a.ts", "content A\n");
    const tabB = makeTab("/tmp/t0118-cmd-e-b.ts", "t0118-cmd-e-b.ts", "content B\n");
    disk.set(tabA.path, tabA.content);
    disk.set(tabB.path, tabB.content);
    const store = createTestStore();
    store.dispatch(tabOpened(tabA));
    store.dispatch(tabOpened(tabB));
    store.dispatch(userTabActivated(tabA.id));
    store.dispatch(fileOpened({ path: tabB.path, source: "project" }));
    store.dispatch(fileOpened({ path: tabA.path, source: "project" }));

    renderWithProviders(
      <PiSessionShellContext.Provider value={piSessionShellTestValue}>
        <EditorAreaFixture />
        <RecentsPickerModal />
      </PiSessionShellContext.Provider>,
      { store },
    );

    expect(screen.getAllByTestId("mock-monaco-editor")).toHaveLength(1);
    expect(screen.getByTestId("mock-monaco-editor").getAttribute("data-default-value")).toContain(
      "content A",
    );

    act(() => {
      store.dispatch(userRecentsPickerShown());
    });
    await screen.findByText("t0118-cmd-e-b.ts");
    fireEvent.click(screen.getByText("t0118-cmd-e-b.ts"));

    await waitFor(() => expect(store.getState().tabs.activeTabId).toBe(tabB.id));
    expect(store.getState().tabs.editorViewStateByTabId[tabA.id]).toEqual({
      position: { lineNumber: 17, column: 9 },
      selection: {
        selectionStartLineNumber: 17,
        selectionStartColumn: 3,
        positionLineNumber: 17,
        positionColumn: 9,
      },
      scrollTop: 512,
      scrollLeft: 24,
      markdownPreviewScrollTop: 0,
      markdownPreviewScrollLeft: 0,
      monacoViewState: { cursorState: [{ position: { lineNumber: 17, column: 9 } }] },
    });
    expect(store.getState().tabs.byId[tabA.id]?.content).toBe("content A dirty via cmd-e");
    expect(disk.get(tabA.path)).toBe("content A dirty via cmd-e");

    act(() => {
      store.dispatch(userRecentsPickerShown());
    });
    await screen.findByText("t0118-cmd-e-a.ts");
    fireEvent.click(screen.getByText("t0118-cmd-e-a.ts"));

    await waitFor(() => expect(store.getState().tabs.activeTabId).toBe(tabA.id));
    const remountedA = await waitFor(() => {
      const editor = mountedEditors.find((candidate) =>
        candidate.defaultValue.includes("content A dirty via cmd-e"),
      );
      expect(editor).toBeTruthy();
      return editor!;
    });

    await waitFor(() => {
      expect(remountedA.setSelection).toHaveBeenCalledWith({
        selectionStartLineNumber: 17,
        selectionStartColumn: 3,
        positionLineNumber: 17,
        positionColumn: 9,
      });
      expect(remountedA.setScrollTop).toHaveBeenCalledWith(512);
      expect(remountedA.setScrollLeft).toHaveBeenCalledWith(24);
    });
  });

  it("preserves the selected markdown source/preview mode across recents switches", async () => {
    const tabA = makeTab("/tmp/t0118-cmd-e-a.md", "t0118-cmd-e-a.md", "# Markdown A\n", true);
    const tabB = makeTab("/tmp/t0118-cmd-e-b.ts", "t0118-cmd-e-b.ts", "content B\n");
    disk.set(tabA.path, tabA.content);
    disk.set(tabB.path, tabB.content);
    const store = createTestStore();
    store.dispatch(tabOpened(tabA));
    store.dispatch(tabOpened(tabB));
    store.dispatch(tabMarkdownModeChanged({ tabId: tabA.id, mode: "preview" }));
    store.dispatch(userTabActivated(tabA.id));
    store.dispatch(fileOpened({ path: tabB.path, source: "project" }));
    store.dispatch(fileOpened({ path: tabA.path, source: "project" }));

    renderWithProviders(
      <PiSessionShellContext.Provider value={piSessionShellTestValue}>
        <EditorAreaFixture />
        <RecentsPickerModal />
      </PiSessionShellContext.Provider>,
      { store },
    );

    expect(screen.getByText("Markdown A")).toBeDefined();
    expect(screen.queryByTestId("mock-monaco-editor")).toBeNull();

    act(() => {
      store.dispatch(userRecentsPickerShown());
    });
    await screen.findByText("t0118-cmd-e-b.ts");
    fireEvent.click(screen.getByText("t0118-cmd-e-b.ts"));
    await waitFor(() => expect(store.getState().tabs.activeTabId).toBe(tabB.id));
    disk.set(tabA.path, "# Markdown A updated on disk\n");

    act(() => {
      store.dispatch(userRecentsPickerShown());
    });
    await screen.findByText("t0118-cmd-e-a.md");
    fireEvent.click(screen.getByText("t0118-cmd-e-a.md"));
    await waitFor(() => expect(store.getState().tabs.activeTabId).toBe(tabA.id));

    expect(store.getState().tabs.markdownModeByTabId[tabA.id]).toBe("preview");
    expect(screen.getByText("Markdown A updated on disk")).toBeDefined();
    expect(screen.queryByTestId("mock-monaco-editor")).toBeNull();
  });
});
