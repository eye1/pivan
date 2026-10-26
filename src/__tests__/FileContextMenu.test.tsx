import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  FileContextMenu,
  type ActiveFileContextMenu,
  type FileContextMenuHandlers,
} from "../features/workspace/ui/FileContextMenu";

describe("FileContextMenu internal-open opt-in", () => {
  it.each([
    ["file", undefined, true],
    ["file", true, false],
    ["directory", true, true],
  ] as const)(
    "omits the action for kind=%s flag=%s handler=%s",
    (targetKind, canOpenInPivan, withHandler) => {
      const menu: ActiveFileContextMenu = {
        x: 0,
        y: 0,
        targetPath: "/ws/README.md",
        targetKind,
        canOpenInPivan,
        createParentPath: "/ws",
        deleteParentPath: "/ws",
        githubUrl: null,
        isResolvingGitHubUrl: false,
      };
      const handlers: FileContextMenuHandlers = {
        rootPath: "/ws",
        onOpenInPivan: withHandler ? vi.fn(async () => undefined) : undefined,
        onOpenWithSystemApp: vi.fn(async () => undefined),
        onCreateDirectory: vi.fn(),
        onCreateMarkdownFile: vi.fn(),
        onCreateTextFile: vi.fn(),
        onDeleteEntry: vi.fn(),
      };
      const onClose = vi.fn();
      render(<FileContextMenu menu={menu} handlers={handlers} onClose={onClose} />);
      expect(screen.queryByText("Open in Pivan")).toBeNull();
      fireEvent.click(screen.getByText("New folder"));
      expect(handlers.onCreateDirectory).toHaveBeenCalledExactlyOnceWith("/ws");
      expect(onClose).toHaveBeenCalledTimes(1);
    },
  );
});
