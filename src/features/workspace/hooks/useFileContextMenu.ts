import { useEffect, useState } from "react";
import type { ActiveFileContextMenu, FileContextMenuTarget } from "../ui/FileContextMenu";
import { useResolveGitHubUrl } from "../../../hooks/useResolveGitHubUrl";

export function useFileContextMenu() {
  const [contextMenu, setContextMenu] = useState<ActiveFileContextMenu | null>(null);
  const { resolve: resolveGitHubUrlForPath } = useResolveGitHubUrl();

  function openFileContextMenu(menu: FileContextMenuTarget) {
    setContextMenu({
      ...menu,
      canDelete: menu.canDelete ?? true,
      githubUrl: null,
      isResolvingGitHubUrl: true,
    });
    void resolveGitHubUrlForPath(menu.targetPath).then((githubUrl) => {
      setContextMenu((current) => {
        if (!current || current.targetPath !== menu.targetPath) {
          return current;
        }
        return { ...current, githubUrl: githubUrl ?? null, isResolvingGitHubUrl: false };
      });
    });
  }

  function closeFileContextMenu() {
    setContextMenu(null);
  }

  useEffect(() => {
    if (!contextMenu) {
      return;
    }

    const close = () => setContextMenu(null);
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        close();
      }
    };

    window.addEventListener("click", close);
    window.addEventListener("contextmenu", close);
    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("contextmenu", close);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [contextMenu]);

  return { contextMenu, openFileContextMenu, closeFileContextMenu };
}
