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
};

export type ActiveFileContextMenu = FileContextMenuTarget & {
  githubUrl: string | null;
  isResolvingGitHubUrl: boolean;
};

export type FileContextMenuHandlers = {
  rootPath: string;
  onOpenWithSystemApp: (path: string) => Promise<void>;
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

  return (
    <div
      className="project-context-menu"
      style={{ left: menu.x, top: menu.y }}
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
