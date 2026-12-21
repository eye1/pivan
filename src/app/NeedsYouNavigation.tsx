import { useEffect } from "react";
import { usePiSessionShell } from "../features/session-launch/hooks/usePiSessionShell";
import { openTaskArtifactForTask } from "../features/editor/commands";
import { openTaskByPath } from "../features/workspace/state/selectionThunks";
import { listenNeedsYouClick } from "../services/needsYouNotifications";
import { useAppStore } from "../store/hooks";
import { appSettingsClosed, sidebarHiddenSet } from "../store/slices/uiPrefsSlice";
import { needsYouDestination } from "./needsYouDestination";

export function NeedsYouNavigation() {
  const { selectPiSession } = usePiSessionShell();
  const store = useAppStore();
  useEffect(() => {
    let disposed = false;
    const subscription = listenNeedsYouClick((target) => {
      if (disposed) return;
      const state = store.getState();
      const destination = needsYouDestination(
        target,
        state.workspace.summary,
        state.piRpc.sessions[target.sessionId]?.isConnected === true,
      );
      if (!destination) return;
      if (state.uiPrefs.appSettingsSection !== null) store.dispatch(appSettingsClosed());
      if (destination.kind === "session") {
        selectPiSession(destination.id, { showSession: true });
      } else {
        if (state.uiPrefs.sidebarHidden) store.dispatch(sidebarHiddenSet(false));
        void store.dispatch(openTaskByPath({ taskPath: destination.task.path }));
        if (destination.task.hasChecklist) {
          void store.dispatch(
            openTaskArtifactForTask({ task: destination.task, fileName: "checklist.md" }),
          );
        }
      }
    });
    void subscription.catch(() =>
      console.warn("Could not listen for needs-you notification clicks"),
    );
    return () => {
      disposed = true;
      void subscription.then(
        (unlisten) => unlisten(),
        () => {},
      );
    };
  }, [store, selectPiSession]);
  return null;
}
