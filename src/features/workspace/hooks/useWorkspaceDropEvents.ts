import { useEffect, useEffectEvent, type RefObject } from "react";
import { dirnamePath } from "../../../parsers/path-helpers";
import { listenWorkspaceFileDrops } from "../../../services/workspace";
import { WORKSPACE_SCRATCH_DIR } from "../../../shared/workspaceScratch";

function workspaceDropFolder(tree: HTMLElement, hit: Element | null) {
  if (!hit || !tree.contains(hit)) return undefined;
  const row = hit.closest<HTMLElement>("[data-workspace-path]");
  const path = row && tree.contains(row) ? row.dataset.workspacePath : null;
  if (!path) return null;
  return row?.dataset.workspaceKind === "directory" ? path : dirnamePath(path);
}

function eligibleDropHint(root: string, folder: string) {
  const normalizedRoot = root.replace(/\/$/, "");
  return [WORKSPACE_SCRATCH_DIR, "artifacts"].some((component) => {
    const allowed = `${normalizedRoot}/${component}`;
    return folder === allowed || folder.startsWith(`${allowed}/`);
  });
}

export function useWorkspaceDropEvents({
  tree,
  enabled,
  root,
  onDrop,
  onError,
}: {
  tree: RefObject<HTMLDivElement | null>;
  enabled: boolean;
  root: string;
  onDrop: (folder: string | null, paths: string[], signal: AbortSignal) => Promise<void>;
  onError: (message: string) => void;
}) {
  const handleDrop = useEffectEvent(onDrop);
  const reportError = useEffectEvent(onError);

  useEffect(() => {
    const container = tree.current;
    if (!enabled || !container) return;
    container.setAttribute("data-workspace-drop-surface", "true");
    const scope = new AbortController();
    let unlisten: (() => void) | undefined;
    let hasPaths = false;
    let transferring = false;
    let highlighted: HTMLElement | null = null;
    function highlight(row: HTMLElement | null) {
      if (row === highlighted) return;
      highlighted?.removeAttribute("data-workspace-drop-highlight");
      row?.setAttribute("data-workspace-drop-highlight", "true");
      highlighted = row;
    }
    void Promise.resolve(
      listenWorkspaceFileDrops((event) => {
        if (scope.signal.aborted) return;
        if (event.type === "leave") {
          hasPaths = false;
          highlight(null);
          return;
        }
        if (event.type === "enter") hasPaths = event.paths.length > 0;
        const scale = navigator.userAgent.includes("Macintosh") ? 1 : window.devicePixelRatio || 1;
        const hit = document.elementFromPoint(event.position.x / scale, event.position.y / scale);
        const folder = workspaceDropFolder(container, hit);
        if (event.type !== "drop") {
          const row =
            !transferring && hasPaths && folder && eligibleDropHint(root, folder)
              ? Array.from(
                  container.querySelectorAll<HTMLElement>('[data-workspace-kind="directory"]'),
                ).find((candidate) => candidate.dataset.workspacePath === folder)
              : undefined;
          highlight(row ?? null);
          return;
        }
        highlight(null);
        hasPaths = false;
        if (folder === undefined || transferring) return;
        transferring = true;
        void handleDrop(folder, event.paths, scope.signal)
          .catch((error: unknown) => {
            if (!scope.signal.aborted) reportError(String(error));
          })
          .finally(() => {
            transferring = false;
          });
      }),
    )
      .then((release) => {
        if (scope.signal.aborted) release?.();
        else unlisten = release;
      })
      .catch((error: unknown) => {
        if (!scope.signal.aborted) reportError(`File drops are unavailable: ${String(error)}`);
      });
    return () => {
      scope.abort();
      container.removeAttribute("data-workspace-drop-surface");
      highlight(null);
      unlisten?.();
    };
  }, [enabled, root, tree]);
}
