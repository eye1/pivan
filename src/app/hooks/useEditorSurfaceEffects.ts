import { useCallback, useEffect, useState } from "react";
import { userOpenCockpit, userOpenEditor } from "../../features/editor/commands";
import { requestHarnessGitCleanup } from "../../features/git/state/explicitCleanup";
import { onShowAbout } from "../../services/about";
import { useAppDispatch } from "../../store/hooks";
import { editorShortcut } from "../editorSurface";

export function useEditorSurfaceNavigation({
  hideKanban,
  openKanban,
  openNewSession: handleNewPiSession,
}: {
  hideKanban: () => void;
  openKanban: () => void;
  openNewSession: () => void;
}) {
  const dispatch = useAppDispatch();
  const openCockpit = useCallback(() => {
    hideKanban();
    void dispatch(userOpenCockpit());
  }, [dispatch, hideKanban]);
  const openEditor = useCallback(() => {
    hideKanban();
    dispatch(userOpenEditor());
  }, [dispatch, hideKanban]);

  useEffect(() => {
    const surfaces = { cockpit: openCockpit, kanban: openKanban, editor: openEditor };
    const handleKeyDown = (event: KeyboardEvent) => {
      const action = editorShortcut(event);
      if (action === null) return;
      event.preventDefault();
      event.stopPropagation();
      if (action === "newSession") handleNewPiSession();
      else surfaces[action]();
    };
    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [openCockpit, openEditor, openKanban, handleNewPiSession]);

  return { openCockpit, openEditor };
}

export function useActiveDiffCleanup(path: string | null) {
  const dispatch = useAppDispatch();
  useEffect(() => {
    if (path) requestHarnessGitCleanup(dispatch, path);
  }, [dispatch, path]);
}

export function useEditorAbout() {
  const [showAbout, setShowAbout] = useState(false);
  useEffect(() => {
    const open = () => setShowAbout(true);
    const unlistenPromise = onShowAbout(open);
    window.addEventListener("pivan-dev-bridge-open-about", open);
    return () => {
      window.removeEventListener("pivan-dev-bridge-open-about", open);
      void unlistenPromise.then((unlisten) => unlisten());
    };
  }, []);
  return { showAbout, setShowAbout };
}
