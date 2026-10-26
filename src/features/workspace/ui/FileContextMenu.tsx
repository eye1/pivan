import { useLayoutEffect, useRef, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { workspaceRelativePath } from "../../../utils";

type FileContextMenuKind = "file" | "directory";

export type FileContextMenuTarget = {
  x: number;
  y: number;
  createParentPath: string;
  deleteParentPath: string;
  targetPath: string;
  targetKind: FileContextMenuKind;
  canDelete?: boolean;
  canOpenInPivan?: boolean;
  canRemoveWorktree?: boolean;
};

export type ActiveFileContextMenu = FileContextMenuTarget & {
  githubUrl: string | null;
  isResolvingGitHubUrl: boolean;
};

export type FileContextMenuHandlers = {
  rootPath: string;
  onRemoveWorktree?: (path: string) => void;
  onOpenWithSystemApp: (path: string) => Promise<void>;
  onOpenInPivan?: (path: string) => Promise<void>;
  onCreateDirectory: (parentPath: string) => void;
  onCreateMarkdownFile: (parentPath: string) => void;
  onCreateTextFile: (parentPath: string) => void;
  onDeleteEntry: (parentPath: string, targetPath: string, kind: FileContextMenuKind) => void;
};

export function FileContextMenu({
  menu,
  handlers,
  onClose,
}: {
  menu: ActiveFileContextMenu;
  handlers: FileContextMenuHandlers;
  onClose: () => void;
}) {
  const canDelete = menu.canDelete !== false && menu.targetPath !== handlers.rootPath;
  const menuRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: menu.x, top: menu.y });

  useLayoutEffect(() => {
    const placeMenu = () => {
      const bounds = menuRef.current?.getBoundingClientRect();
      if (!bounds) return;
      // Sources rows can sit near the window bottom. Keep every action reachable,
      // including Delete at the end, without changing the selected entry.
      setPosition({
        left: Math.max(8, Math.min(menu.x, window.innerWidth - bounds.width - 8)),
        top: Math.max(8, Math.min(menu.y, window.innerHeight - bounds.height - 8)),
      });
    };
    placeMenu();
    window.addEventListener("resize", placeMenu);
    return () => window.removeEventListener("resize", placeMenu);
  }, [menu]);

  return (
    <div
      ref={menuRef}
      className="project-context-menu"
      style={position}
      onClick={(event) => event.stopPropagation()}
    >
      <button
        className="project-context-menu-item"
        onClick={() => {
          handlers.onCreateDirectory(menu.createParentPath);
          onClose();
        }}
      >
        New folder
      </button>
      <button
        className="project-context-menu-item"
        onClick={() => {
          handlers.onCreateMarkdownFile(menu.createParentPath);
          onClose();
        }}
      >
        New .md file
      </button>
      <button
        className="project-context-menu-item"
        onClick={() => {
          handlers.onCreateTextFile(menu.createParentPath);
          onClose();
        }}
      >
        New .txt file
      </button>
      <button
        className="project-context-menu-item"
        onClick={() => {
          void navigator.clipboard.writeText(
            workspaceRelativePath(menu.targetPath, handlers.rootPath),
          );
          onClose();
        }}
      >
        Copy file path
      </button>
      {menu.targetKind === "file" && menu.canOpenInPivan && handlers.onOpenInPivan ? (
        <button
          className="project-context-menu-item"
          onClick={() => {
            void handlers.onOpenInPivan?.(menu.targetPath);
            onClose();
          }}
        >
          Open in Pivan
        </button>
      ) : null}
      {menu.targetKind === "file" ? (
        <button
          className="project-context-menu-item"
          onClick={() => {
            void handlers.onOpenWithSystemApp(menu.targetPath);
            onClose();
          }}
        >
          Open with System App
        </button>
      ) : null}
      <button
        className="project-context-menu-item"
        disabled={menu.isResolvingGitHubUrl || !menu.githubUrl}
        onClick={() => {
          if (!menu.githubUrl) {
            return;
          }
          void navigator.clipboard.writeText(menu.githubUrl);
          onClose();
        }}
      >
        {menu.isResolvingGitHubUrl ? "Resolving GitHub link…" : "Copy GitHub link"}
      </button>
      <button
        className="project-context-menu-item"
        disabled={menu.isResolvingGitHubUrl || !menu.githubUrl}
        onClick={() => {
          if (!menu.githubUrl) {
            return;
          }
          void openUrl(menu.githubUrl);
          onClose();
        }}
      >
        Open GitHub link
      </button>
      {menu.canRemoveWorktree && handlers.onRemoveWorktree ? (
        <button
          className="project-context-menu-item danger-menu-item"
          onClick={() => {
            handlers.onRemoveWorktree?.(menu.targetPath);
            onClose();
          }}
        >
          Remove worktree…
        </button>
      ) : null}
      {canDelete ? (
        <button
          className="project-context-menu-item danger-menu-item"
          onClick={() => {
            handlers.onDeleteEntry(menu.deleteParentPath, menu.targetPath, menu.targetKind);
            onClose();
          }}
        >
          {menu.targetKind === "directory" ? "Delete folder" : "Delete file"}
        </button>
      ) : null}
    </div>
  );
}
