import { createRef } from "react";
import { Provider } from "react-redux";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { capturedBindings } from "./callbackCapture";
import { ProjectTreePanel } from "../features/workspace/ui/ProjectTreePanel";
import { installClipboardMock, installResizeObserverMock } from "./test-utils";
import type { ProjectTreeNode } from "../types";
import { SourcesTreePanel } from "../features/workspace/ui/SourcesTreePanel";
import { DeleteEntryModal } from "../features/workspace/ui/DeleteEntryModal";
import { sourceBrowserSlice } from "../features/workspace/state/sourceBrowserSlice";
import { gitDiffPathSelected } from "../features/git/state/gitSlice";
import { tabContentDirtied } from "../features/editor/state/tabsSlice";
import { createTestStore } from "./factories/store";
import * as sourceService from "../services/sourceBrowser";
import * as workspaceService from "../services/workspace";

vi.mock("../services/sourceBrowser");
vi.mock("../services/workspace");

const { mockOpenUrl, mockResolveGitHubUrl, mockTreeRenderCount } = vi.hoisted(() => ({
  mockOpenUrl: vi.fn(),
  mockResolveGitHubUrl: vi.fn(),
  mockTreeRenderCount: { value: 0 },
}));

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: mockOpenUrl,
}));

vi.mock("../features/workspace/hooks/useResolveGitHubUrl", () => ({
  useResolveGitHubUrl: () => ({ resolve: mockResolveGitHubUrl }),
}));

vi.mock("react-arborist", async () => {
  const React = await import("react");

  function flatten(nodes: ProjectTreeNode[]): ProjectTreeNode[] {
    return nodes.flatMap((node) => [node, ...flatten(node.children ?? [])]);
  }

  const Tree = React.forwardRef(function MockTree(
    props: {
      data: ProjectTreeNode[];
      width: number;
      height: number;
      selection?: string;
      children: (args: {
        node: {
          data: ProjectTreeNode;
          isSelected: boolean;
          isOpen: boolean;
        };
        style: React.CSSProperties;
        dragHandle: (el: HTMLDivElement | null) => void;
      }) => React.ReactNode;
    },
    ref: React.Ref<{
      open: (path: string) => void;
      close: (path: string) => void;
      select: (path: string, opts?: { focus: boolean }) => void;
    }>,
  ) {
    mockTreeRenderCount.value += 1;
    const opened = React.useRef(new Set<string>());
    const [, forceRender] = React.useState(0);

    React.useImperativeHandle(ref, () => ({
      open: (path: string) => {
        opened.current.add(path);
        forceRender((tick) => tick + 1);
      },
      close: (path: string) => {
        opened.current.delete(path);
        forceRender((tick) => tick + 1);
      },
      select: vi.fn(),
    }));

    return (
      <div data-testid="mock-tree" data-width={props.width} data-height={props.height}>
        {flatten(props.data).map((node) => (
          <div key={node.id} data-testid={`tree-row-${node.name}`}>
            {props.children({
              node: {
                data: node,
                isSelected: props.selection === node.path,
                isOpen: opened.current.has(node.path),
              },
              style: {},
              dragHandle: vi.fn(),
            })}
          </div>
        ))}
      </div>
    );
  });

  return { Tree };
});

function makeTree(): ProjectTreeNode[] {
  return [
    {
      id: "/ws/docs",
      name: "docs",
      path: "/ws/docs",
      isDirectory: true,
      isFile: false,
      children: [
        {
          id: "/ws/docs/readme.md",
          name: "readme.md",
          path: "/ws/docs/readme.md",
          isDirectory: false,
          isFile: true,
          children: [],
        },
      ],
    },
  ];
}

function renderPanel(overrides: Partial<React.ComponentProps<typeof ProjectTreePanel>> = {}) {
  const props: React.ComponentProps<typeof ProjectTreePanel> = {
    treeRef: createRef(),
    data: makeTree(),
    rootPath: "/ws",
    expandedPaths: [],
    loadingDirectories: [],
    onToggleDirectory: vi.fn(async () => undefined),
    onOpenFile: vi.fn(async () => undefined),
    onOpenWithSystemApp: vi.fn(async () => undefined),
    onCreateDirectory: vi.fn(),
    onCreateMarkdownFile: vi.fn(),
    onCreateTextFile: vi.fn(),
    onDeleteEntry: vi.fn(),
    projectSelectedPath: null,
    ...overrides,
  };
  return { ...render(<ProjectTreePanel {...props} />), props };
}

describe("ProjectTreePanel", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("keeps resize captures narrow while sizing and file actions remain current", async () => {
    let notifyResize!: ResizeObserverCallback;
    const observe = vi.fn();
    const disconnect = vi.fn();
    const construct = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: ResizeObserverCallback) {
          construct();
          notifyResize = callback;
        }
        observe = observe;
        disconnect = disconnect;
      },
    );
    const { props, rerender, unmount } = renderPanel();
    const firstCallback = notifyResize;
    const tree = screen.getByTestId("mock-tree");
    const resize = (entries: ResizeObserverEntry[]) => {
      act(() => notifyResize(entries, {} as ResizeObserver));
    };
    expect(observe).toHaveBeenCalledWith(tree.parentElement);
    resize([]);
    expect(tree).toHaveAttribute("data-width", "280");
    expect(tree).toHaveAttribute("data-height", "320");
    resize([{ contentRect: { width: 281.9, height: 100.5 } } as ResizeObserverEntry]);
    expect(tree).toHaveAttribute("data-width", "281");
    // T1512: the tree must fit the space above the pinned footer, not force 180px.
    expect(tree).toHaveAttribute("data-height", "100");
    resize([{ contentRect: { width: 281.9, height: 0 } } as ResizeObserverEntry]);
    expect(tree).toHaveAttribute("data-height", "1");
    const onOpenFile = vi.fn(async () => undefined);
    rerender(<ProjectTreePanel {...props} onOpenFile={onOpenFile} />);
    fireEvent.click(screen.getByText("readme.md"));
    expect(onOpenFile).toHaveBeenCalledWith("/ws/docs/readme.md");
    expect(props.onOpenFile).not.toHaveBeenCalled();
    expect(notifyResize).toBe(firstCallback);
    expect(construct).toHaveBeenCalledTimes(1);
    resize([{ contentRect: { width: 120.5, height: 400.9 } } as ResizeObserverEntry]);
    expect(tree).toHaveAttribute("data-width", "180");
    expect(tree).toHaveAttribute("data-height", "400");
    unmount();
    expect(disconnect).toHaveBeenCalledTimes(1);
    const bindings = await capturedBindings(firstCallback);
    expect(bindings).toContain("setSize");
    expect(bindings).not.toContain("onOpenFile");
    expect(bindings).not.toContain("data");
    expect(bindings).not.toContain("openContextMenu");
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockTreeRenderCount.value = 0;
    mockResolveGitHubUrl.mockResolvedValue("https://github.test/repo/blob/main/docs/readme.md");
    installResizeObserverMock();
    installClipboardMock();
  });

  it("renders directory and file rows with selected and loading state", () => {
    renderPanel({
      projectSelectedPath: "/ws/docs/readme.md",
      loadingDirectories: ["/ws/docs"],
    });

    expect(screen.getByText("docs")).toBeDefined();
    expect(screen.getByText("readme.md")).toBeDefined();
    expect(screen.getByText("loading")).toBeDefined();
    expect(screen.getByText("readme.md").closest("button")?.className).toContain("active");
  });

  it("routes directory clicks through controlled expansion and file clicks through onOpenFile", () => {
    const onToggleDirectory = vi.fn(async () => undefined);
    const onOpenFile = vi.fn(async () => undefined);
    renderPanel({ onToggleDirectory, onOpenFile });

    fireEvent.click(screen.getByText("docs"));
    expect(onToggleDirectory).toHaveBeenCalledWith("/ws/docs", true);

    fireEvent.click(screen.getByText("readme.md"));
    expect(onOpenFile).toHaveBeenCalledWith("/ws/docs/readme.md");
  });

  it("opens the root context menu and runs create actions", () => {
    const onCreateDirectory = vi.fn();
    const onCreateMarkdownFile = vi.fn();
    const onCreateTextFile = vi.fn();
    renderPanel({ onCreateDirectory, onCreateMarkdownFile, onCreateTextFile });

    fireEvent.contextMenu(screen.getByTestId("mock-tree").parentElement!, {
      clientX: 10,
      clientY: 20,
    });
    expect(screen.queryByText("Open with System App")).toBeNull();

    fireEvent.click(screen.getByText("New folder"));
    expect(onCreateDirectory).toHaveBeenCalledWith("/ws");

    fireEvent.contextMenu(screen.getByTestId("mock-tree").parentElement!, {
      clientX: 10,
      clientY: 20,
    });
    fireEvent.click(screen.getByText("New .md file"));
    expect(onCreateMarkdownFile).toHaveBeenCalledWith("/ws");

    fireEvent.contextMenu(screen.getByTestId("mock-tree").parentElement!, {
      clientX: 10,
      clientY: 20,
    });
    fireEvent.click(screen.getByText("New .txt file"));
    expect(onCreateTextFile).toHaveBeenCalledWith("/ws");
  });

  it("resolves GitHub links for entry context menus and supports copy/open/delete", async () => {
    const onDeleteEntry = vi.fn();
    renderPanel({ onDeleteEntry });

    fireEvent.contextMenu(screen.getByText("readme.md"), { clientX: 15, clientY: 25 });

    expect(mockResolveGitHubUrl).toHaveBeenCalledWith("/ws/docs/readme.md");
    await waitFor(() => expect(screen.getByText("Copy GitHub link")).not.toBeDisabled());

    fireEvent.click(screen.getByText("Copy file path"));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith("docs/readme.md");

    fireEvent.contextMenu(screen.getByText("readme.md"), { clientX: 15, clientY: 25 });
    await waitFor(() => expect(screen.getByText("Open GitHub link")).not.toBeDisabled());
    fireEvent.click(screen.getByText("Open GitHub link"));
    expect(mockOpenUrl).toHaveBeenCalledWith("https://github.test/repo/blob/main/docs/readme.md");

    fireEvent.contextMenu(screen.getByText("readme.md"), { clientX: 15, clientY: 25 });
    fireEvent.click(screen.getByText("Delete file"));
    expect(onDeleteEntry).toHaveBeenCalledWith("/ws/docs", "/ws/docs/readme.md", "file");
  });

  it("keeps the last folder action inside the viewport without losing the clicked target", () => {
    const bounds = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue(new DOMRect(0, 0, 180, 300));
    try {
      const { container, props } = renderPanel();
      fireEvent.contextMenu(screen.getByText("docs"), {
        clientX: window.innerWidth - 10,
        clientY: window.innerHeight - 10,
      });
      const menu = container.querySelector<HTMLElement>(".project-context-menu")!;
      expect(menu.style.left).toBe(`${window.innerWidth - 188}px`);
      expect(menu.style.top).toBe(`${window.innerHeight - 308}px`);
      fireEvent.click(screen.getByText("Delete folder"));
      expect(props.onDeleteEntry).toHaveBeenCalledWith("/ws", "/ws/docs", "directory");

      fireEvent.contextMenu(screen.getByText("docs"), { clientX: 20, clientY: 30 });
      expect(container.querySelector<HTMLElement>(".project-context-menu")!.style.top).toBe("30px");
      bounds.mockReturnValue(new DOMRect(0, 0, window.innerWidth, window.innerHeight));
      fireEvent.resize(window);
      const resized = container.querySelector<HTMLElement>(".project-context-menu")!;
      expect(resized.style.left).toBe("8px");
      expect(resized.style.top).toBe("8px");
    } finally {
      bounds.mockRestore();
    }
  });

  it("shows Open with System App for files only and invokes the file callback", () => {
    const onOpenWithSystemApp = vi.fn(async () => undefined);
    renderPanel({ onOpenWithSystemApp });

    fireEvent.contextMenu(screen.getByText("readme.md"), { clientX: 15, clientY: 25 });
    expect(screen.queryByText("Open in Pivan")).toBeNull();
    fireEvent.click(screen.getByText("Open with System App"));

    expect(onOpenWithSystemApp).toHaveBeenCalledWith("/ws/docs/readme.md");
    expect(screen.queryByText("Open with System App")).toBeNull();

    fireEvent.contextMenu(screen.getByText("docs"), { clientX: 15, clientY: 25 });
    expect(screen.queryByText("Open with System App")).toBeNull();
  });

  it("keeps GitHub actions disabled when no repository URL resolves", async () => {
    mockResolveGitHubUrl.mockResolvedValue(null);
    renderPanel();

    fireEvent.contextMenu(screen.getByText("readme.md"), { clientX: 15, clientY: 25 });

    await waitFor(() => expect(screen.getByText("Copy GitHub link")).toBeDisabled());
    expect(screen.getByText("Open GitHub link")).toBeDisabled();
  });

  it.each([
    ["primary", "child folder"],
    ["primary", "child folder/nested folder"],
    ["worktree", "child folder"],
    ["worktree", "child folder/nested folder"],
  ] as const)(
    "routes %s %s row deletion through cancel, failure and successful cleanup",
    async (kind, relative) => {
      const checkout = kind === "primary" ? "/repos/app" : "/worktrees/app/task";
      const target = `${checkout}/${relative}`;
      const parent = target.slice(0, target.lastIndexOf("/"));
      const file = `${target}/target.txt`;
      const entry = (path: string, directory: boolean) => ({
        path,
        name: path.split("/").pop()!,
        isDirectory: directory,
        isFile: !directory,
      });
      const source = sourceBrowserSlice.getInitialState();
      const store = createTestStore({
        sourceBrowser: {
          ...source,
          catalog: [{ path: checkout, kind, name: "task", repository: "app" }],
          entries: {
            [checkout]: [entry(`${checkout}/child folder`, true)],
            ...(parent !== checkout ? { [parent]: [entry(target, true)] } : {}),
            [target]: [entry(file, false)],
          },
        },
      });
      vi.mocked(sourceService.readSourceFile).mockResolvedValue("fixture");
      vi.mocked(sourceService.readSourceDirectory).mockResolvedValue([]);
      vi.mocked(sourceService.deleteSourceEntry)
        .mockRejectedValueOnce(new Error("permission denied"))
        .mockResolvedValue(undefined);
      render(
        <Provider stabilityCheck="always" store={store}>
          <SourcesTreePanel />
          <DeleteEntryModal />
        </Provider>,
      );
      fireEvent.click(screen.getByText("target.txt"));
      await waitFor(() => expect(Object.values(store.getState().tabs.byId)).toHaveLength(1));
      store.dispatch(gitDiffPathSelected(file));
      const openDelete = () => {
        fireEvent.contextMenu(screen.getByText(target.split("/").pop()!));
        fireEvent.click(screen.getByRole("button", { name: "Delete folder" }));
      };
      openDelete();
      expect(store.getState().modal.deleteEntryRequest).toEqual({
        parentPath: parent,
        targetPath: target,
        kind: "directory",
        sourceCheckout: checkout,
      });
      expect(screen.getByText("This removes the folder and everything inside it.")).toBeDefined();
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      expect(sourceService.deleteSourceEntry).not.toHaveBeenCalled();
      expect(store.getState().sourceBrowser.selected).toBe(file);

      openDelete();
      fireEvent.click(screen.getByRole("button", { name: "Delete" }));
      await waitFor(() =>
        expect(store.getState().uiPrefs.workspaceError).toContain("permission denied"),
      );
      expect(store.getState().sourceBrowser.entries[target]).toHaveLength(1);
      expect(store.getState().sourceBrowser.selected).toBe(file);
      expect(Object.values(store.getState().tabs.byId)).toHaveLength(1);
      expect(store.getState().modal.deleteEntryRequest?.targetPath).toBe(target);
      expect(sourceService.readSourceDirectory).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole("button", { name: "Delete" }));
      await waitFor(() => expect(store.getState().modal.deleteEntryRequest).toBeNull());
      expect(sourceService.deleteSourceEntry).toHaveBeenLastCalledWith(checkout, target);
      expect(sourceService.readSourceDirectory).toHaveBeenCalledWith(checkout, parent);
      expect(store.getState().sourceBrowser.entries[target]).toBeUndefined();
      expect(store.getState().sourceBrowser.selected).toBeNull();
      expect(Object.values(store.getState().tabs.byId)).toHaveLength(0);
      expect(store.getState().git.selectedDiffPath).toBe("");
      expect(store.getState().uiPrefs.workspaceError).toBeNull();
      expect(workspaceService.deleteWorkspaceEntry).not.toHaveBeenCalled();
    },
  );

  it("routes the worktree root to confirmation, cancellation, refusal and successful reconciliation", async () => {
    Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
      configurable: true,
      value: function (this: HTMLDialogElement) {
        this.setAttribute("open", "");
      },
    });
    const checkout: sourceService.SourceCheckout = {
      path: "/worktrees/app/task",
      kind: "worktree",
      name: "task",
      repository: "app",
    };
    const store = createTestStore({
      sourceBrowser: {
        ...sourceBrowserSlice.getInitialState(),
        workspaceRoot: "/ws",
        catalog: [checkout],
        selected: checkout.path,
      },
    });
    const result: sourceService.SourceWorktreeResult = {
      state: "eligible",
      workspace: "/ws",
      checkout: checkout.path,
      repository: "app",
      branch: "task-branch",
      reason: "Eligible after fresh checks",
      token: "a".repeat(64),
    };
    vi.mocked(sourceService.inspectSourceWorktree).mockResolvedValue(result);
    vi.mocked(sourceService.removeSourceWorktree)
      .mockResolvedValueOnce({ ...result, state: "refused", reason: "Git lock appeared" })
      .mockResolvedValueOnce({
        ...result,
        state: "removed",
        reason: "Worktree removed; branches preserved",
      });
    vi.mocked(sourceService.readSourceCatalog).mockRejectedValue(new Error("refresh unavailable"));
    render(
      <Provider stabilityCheck="always" store={store}>
        <SourcesTreePanel />
        <DeleteEntryModal />
      </Provider>,
    );
    const open = () => {
      fireEvent.contextMenu(screen.getByText("Worktree · task"));
      expect(screen.queryByText("Delete folder")).toBeNull();
      fireEvent.click(screen.getByText("Remove worktree…"));
    };
    open();
    await screen.findByText("task-branch");
    expect(screen.getByRole("button", { name: "Remove worktree" })).not.toBeDisabled();
    expect(screen.getByText("task-branch")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(sourceService.removeSourceWorktree).not.toHaveBeenCalled();
    expect(store.getState().sourceBrowser.selected).toBe(checkout.path);
    open();
    await screen.findByText("task-branch");
    fireEvent.click(screen.getByRole("button", { name: "Remove worktree" }));
    await screen.findByText("Git lock appeared");
    expect(store.getState().sourceBrowser.catalog).toEqual([checkout]);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    open();
    await screen.findByText("task-branch");
    fireEvent.click(screen.getByRole("button", { name: "Remove worktree" }));
    await screen.findByText(
      "Worktree was removed, but Sources refresh failed. Refresh Sources to reconcile.",
    );
    expect(sourceService.removeSourceWorktree).toHaveBeenLastCalledWith(
      "/ws",
      checkout.path,
      result.token,
      "discard-worktree",
    );
    expect(store.getState().sourceBrowser.catalog).toEqual([]);
    expect(store.getState().sourceBrowser.selected).toBeNull();
    expect(store.getState().sourceBrowser.generation).toBe(1);
    expect(workspaceService.deleteWorkspaceEntry).not.toHaveBeenCalled();
    expect(sourceService.deleteSourceEntry).not.toHaveBeenCalled();
  });

  it("admits dirty source editor work only after loss confirmation and retains the buffer", async () => {
    Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
      configurable: true,
      value: function (this: HTMLDialogElement) {
        this.setAttribute("open", "");
      },
    });
    const checkout: sourceService.SourceCheckout = {
      path: "/worktrees/app/task",
      kind: "worktree",
      name: "task",
      repository: "app",
    };
    const file = `${checkout.path}/note.txt`;
    const store = createTestStore({
      sourceBrowser: {
        ...sourceBrowserSlice.getInitialState(),
        workspaceRoot: "/ws",
        catalog: [checkout],
        entries: {
          [checkout.path]: [{ name: "note.txt", path: file, isDirectory: false, isFile: true }],
        },
      },
    });
    vi.mocked(sourceService.readSourceFile).mockResolvedValue("saved");
    const result: sourceService.SourceWorktreeResult = {
      state: "eligible",
      workspace: "/ws",
      checkout: checkout.path,
      repository: "app",
      branch: "dirty-branch",
      reason: "Physical worktree verified",
      token: "b".repeat(64),
    };
    vi.mocked(sourceService.inspectSourceWorktree).mockResolvedValue(result);
    vi.mocked(sourceService.removeSourceWorktree).mockResolvedValue({
      ...result,
      state: "removed",
    });
    vi.mocked(sourceService.readSourceCatalog).mockResolvedValue([]);
    render(
      <Provider stabilityCheck="always" store={store}>
        <SourcesTreePanel />
        <DeleteEntryModal />
      </Provider>,
    );
    fireEvent.click(screen.getByText("note.txt"));
    await waitFor(() => expect(store.getState().tabs.order).toHaveLength(1));
    store.dispatch(tabContentDirtied({ tabId: store.getState().tabs.order[0] }));
    fireEvent.contextMenu(screen.getByText("Worktree · task"));
    fireEvent.click(screen.getByText("Remove worktree…"));
    await screen.findByText("dirty-branch");
    expect(screen.getByRole("button", { name: "Remove worktree" })).not.toBeDisabled();
    expect(sourceService.inspectSourceWorktree).toHaveBeenCalled();
    expect(sourceService.removeSourceWorktree).not.toHaveBeenCalled();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove worktree" }));
    await waitFor(() =>
      expect(store.getState().modal.removeWorktreeRequest?.result?.state).toBe("removed"),
    );
    const retained = store.getState().tabs.byId[store.getState().tabs.order[0]];
    expect(retained.isDirty).toBe(true);
    expect(retained.isReadOnly).toBe(true);
    expect(sourceService.writeSourceFile).not.toHaveBeenCalled();
  });

  it("protects Sources, repository groups and both checkout roots", () => {
    const store = createTestStore({
      sourceBrowser: {
        ...sourceBrowserSlice.getInitialState(),
        catalog: [
          { path: "/repos/app", kind: "primary", name: "app", repository: "app" },
          { path: "/worktrees/app/task", kind: "worktree", name: "task", repository: "app" },
        ],
      },
    });
    render(
      <Provider stabilityCheck="always" store={store}>
        <SourcesTreePanel />
      </Provider>,
    );
    expect(screen.queryByText("Sources", { selector: ".tree-node-name" })).toBeNull();
    fireEvent.contextMenu(screen.getByText("app"));
    expect(screen.queryByText("New folder")).toBeNull();
    fireEvent.contextMenu(document.querySelector(".project-tree-panel")!);
    expect(screen.queryByText("New folder")).toBeNull();
    for (const name of ["Primary clone", "Worktree · task"]) {
      fireEvent.contextMenu(screen.getByText(name));
      expect(screen.getByText("New folder")).toBeDefined();
      expect(screen.queryByText("Delete folder")).toBeNull();
      expect(screen.queryByText("Open in Pivan")).toBeNull();
      fireEvent.keyDown(window, { key: "Escape" });
    }
    expect(store.getState().modal.deleteEntryRequest).toBeNull();
  });

  it("isolates the connected Sources wrapper but still renders source changes", () => {
    const store = createTestStore();
    function Parent({ tick }: { tick: number }) {
      return (
        <div data-tick={tick}>
          <SourcesTreePanel />
        </div>
      );
    }
    const { rerender } = render(
      <Provider stabilityCheck="always" store={store}>
        <Parent tick={0} />
      </Provider>,
    );
    const baseline = mockTreeRenderCount.value;
    for (let tick = 1; tick <= 20; tick++) {
      act(() => store.dispatch(gitDiffPathSelected(`/ws/fact-${tick}`)));
      rerender(
        <Provider stabilityCheck="always" store={store}>
          <Parent tick={tick} />
        </Provider>,
      );
    }
    expect(mockTreeRenderCount.value).toBe(baseline);
    expect(sourceService.readSourceCatalog).not.toHaveBeenCalled();
    expect(sourceService.readSourceDirectory).not.toHaveBeenCalled();

    act(() =>
      store.dispatch(
        sourceBrowserSlice.actions.expansionChanged({ path: "pivan:repository:app", open: true }),
      ),
    );
    expect(mockTreeRenderCount.value).toBeGreaterThan(baseline);
  });

  it("does not re-render the arborist tree for unrelated parent streaming updates", () => {
    const stableProps: React.ComponentProps<typeof ProjectTreePanel> = {
      treeRef: createRef(),
      data: makeTree(),
      rootPath: "/ws",
      expandedPaths: [],
      loadingDirectories: [],
      onToggleDirectory: vi.fn(async () => undefined),
      onOpenFile: vi.fn(async () => undefined),
      onOpenWithSystemApp: vi.fn(async () => undefined),
      onCreateDirectory: vi.fn(),
      onCreateMarkdownFile: vi.fn(),
      onCreateTextFile: vi.fn(),
      onDeleteEntry: vi.fn(),
      projectSelectedPath: null,
    };

    function Parent({ streamTick }: { streamTick: number }) {
      void streamTick;
      return <ProjectTreePanel {...stableProps} />;
    }

    const { rerender } = render(<Parent streamTick={0} />);
    const baselineRenderCount = mockTreeRenderCount.value;

    rerender(<Parent streamTick={1} />);
    rerender(<Parent streamTick={2} />);
    rerender(<Parent streamTick={3} />);

    expect(mockTreeRenderCount.value).toBe(baselineRenderCount);
  });

  it("accepts one directory click after unrelated parent streaming update bursts", () => {
    const onToggleDirectory = vi.fn(async () => undefined);
    const stableProps: React.ComponentProps<typeof ProjectTreePanel> = {
      treeRef: createRef(),
      data: makeTree(),
      rootPath: "/ws",
      expandedPaths: [],
      loadingDirectories: [],
      onToggleDirectory,
      onOpenFile: vi.fn(async () => undefined),
      onOpenWithSystemApp: vi.fn(async () => undefined),
      onCreateDirectory: vi.fn(),
      onCreateMarkdownFile: vi.fn(),
      onCreateTextFile: vi.fn(),
      onDeleteEntry: vi.fn(),
      projectSelectedPath: null,
    };

    function Parent({ streamTick }: { streamTick: number }) {
      void streamTick;
      return <ProjectTreePanel {...stableProps} />;
    }

    const { rerender } = render(<Parent streamTick={0} />);
    for (let tick = 1; tick <= 8; tick += 1) {
      rerender(<Parent streamTick={tick} />);
    }

    fireEvent.click(screen.getByText("docs"));

    expect(onToggleDirectory).toHaveBeenCalledTimes(1);
    expect(onToggleDirectory).toHaveBeenCalledWith("/ws/docs", true);
  });
});
