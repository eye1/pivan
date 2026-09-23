import { createRef } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectTreePanel } from "../features/workspace/ui/ProjectTreePanel";
import { installClipboardMock, installResizeObserverMock } from "./test-utils";
import type { ProjectTreeNode } from "../types";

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
      <div data-testid="mock-tree">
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

  it("shows Open with System App for files only and invokes the file callback", () => {
    const onOpenWithSystemApp = vi.fn(async () => undefined);
    renderPanel({ onOpenWithSystemApp });

    fireEvent.contextMenu(screen.getByText("readme.md"), { clientX: 15, clientY: 25 });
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
