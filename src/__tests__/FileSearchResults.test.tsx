import type { ComponentProps } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FileSearchResults } from "../features/workspace/ui/FileSearchResults";
import { installClipboardMock } from "./test-utils";

const { mockOpenUrl, mockResolveGitHubUrl } = vi.hoisted(() => ({
  mockOpenUrl: vi.fn(),
  mockResolveGitHubUrl: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: mockOpenUrl,
}));

vi.mock("../features/workspace/hooks/useResolveGitHubUrl", () => ({
  useResolveGitHubUrl: () => ({ resolve: mockResolveGitHubUrl }),
}));

function renderResults(overrides: Partial<ComponentProps<typeof FileSearchResults>> = {}) {
  const props: ComponentProps<typeof FileSearchResults> = {
    query: "readme",
    results: [
      {
        name: "README.md",
        path: "/ws/docs/README.md",
        relativePath: "docs/README.md",
      },
    ],
    isSearching: false,
    onOpenFile: vi.fn(),
    fileContextMenuHandlers: {
      rootPath: "/ws",
      onOpenWithSystemApp: vi.fn(async () => undefined),
      onCreateDirectory: vi.fn(),
      onCreateMarkdownFile: vi.fn(),
      onCreateTextFile: vi.fn(),
      onDeleteEntry: vi.fn(),
    },
    ...overrides,
  };

  return { ...render(<FileSearchResults {...props} />), props };
}

describe("FileSearchResults", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    installClipboardMock();
    mockResolveGitHubUrl.mockResolvedValue("https://github.test/repo/blob/main/docs/README.md");
  });

  it("keeps click-to-open behavior for search result rows", () => {
    const onOpenFile = vi.fn();
    renderResults({ onOpenFile });

    fireEvent.click(screen.getByText("README.md"));

    expect(onOpenFile).toHaveBeenCalledWith("/ws/docs/README.md");
  });

  it("opens file context actions from a search result right-click", async () => {
    const onCreateDirectory = vi.fn();
    const onDeleteEntry = vi.fn();
    const onOpenWithSystemApp = vi.fn(async () => undefined);
    renderResults({
      fileContextMenuHandlers: {
        rootPath: "/ws",
        onOpenWithSystemApp,
        onOpenInPivan: vi.fn(async () => undefined),
        onCreateDirectory,
        onCreateMarkdownFile: vi.fn(),
        onCreateTextFile: vi.fn(),
        onDeleteEntry,
      },
    });

    fireEvent.contextMenu(screen.getByText("README.md"), { clientX: 12, clientY: 24 });

    expect(mockResolveGitHubUrl).toHaveBeenCalledWith("/ws/docs/README.md");
    expect(screen.getByText("Open with System App")).toBeDefined();
    expect(screen.queryByText("Open in Pivan")).toBeNull();
    expect(screen.getByText("Delete file")).toBeDefined();

    fireEvent.click(screen.getByText("Copy file path"));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith("docs/README.md");

    fireEvent.contextMenu(screen.getByText("README.md"), { clientX: 12, clientY: 24 });
    fireEvent.click(screen.getByText("New folder"));
    expect(onCreateDirectory).toHaveBeenCalledWith("/ws/docs");

    fireEvent.contextMenu(screen.getByText("README.md"), { clientX: 12, clientY: 24 });
    fireEvent.click(screen.getByText("Open with System App"));
    expect(onOpenWithSystemApp).toHaveBeenCalledWith("/ws/docs/README.md");

    fireEvent.contextMenu(screen.getByText("README.md"), { clientX: 12, clientY: 24 });
    await waitFor(() => expect(screen.getByText("Open GitHub link")).not.toBeDisabled());
    fireEvent.click(screen.getByText("Open GitHub link"));
    expect(mockOpenUrl).toHaveBeenCalledWith("https://github.test/repo/blob/main/docs/README.md");

    fireEvent.contextMenu(screen.getByText("README.md"), { clientX: 12, clientY: 24 });
    fireEvent.click(screen.getByText("Delete file"));
    expect(onDeleteEntry).toHaveBeenCalledWith("/ws/docs", "/ws/docs/README.md", "file");
  });
});
