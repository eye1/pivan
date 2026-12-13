import { useEffect, useRef, useState } from "react";
import { useAppStore } from "../../../store/hooks";
import { piRpcResolveSessionPath } from "../../../services/piRpc";
import { captureSessionLaunchFocus } from "../../editor/state/tabsSlice";
import { activatePinnedSession } from "../application/pinnedSessionResume";
import {
  pinnedResumePresentation,
  type PinnedSession,
  type PinFileLookup,
} from "../domain/pinnedSessions";
import { findResumeSessionOpenNow } from "./resumeSessionOpenNow";
import type { PiSessionShellContextValue, PiSessionTabView } from "./usePiSessionShell";
import { useStartOrdinaryPiSession } from "./useStartOrdinaryPiSession";

type Shell = Pick<PiSessionShellContextValue, "tabs" | "openPiSession" | "selectPiSession">;

export function usePinnedSessionResume(
  pin: PinnedSession,
  workspaceRoot: string,
  openTab: PiSessionTabView | undefined,
  shell: Shell,
) {
  const store = useAppStore();
  const start = useStartOrdinaryPiSession(shell.openPiSession);
  const tabsRef = useRef(shell.tabs);
  const current = useRef(false);
  const attempt = useRef({ inFlight: false });
  const [lookup, setLookup] = useState<PinFileLookup>("checking");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { path } = pin;
  const open = !!openTab;

  useEffect(() => {
    tabsRef.current = shell.tabs;
  }, [shell.tabs]);
  useEffect(() => {
    current.current = true;
    return () => {
      current.current = false;
    };
  }, []);
  useEffect(() => {
    if (open) return;
    let active = true;
    piRpcResolveSessionPath(path).then(
      (resolved) => {
        if (active) setLookup(resolved === path ? "ready" : "missing");
      },
      () => {
        if (active) setLookup("error");
      },
    );
    return () => {
      active = false;
    };
  }, [path, open]);

  const activate = () =>
    activatePinnedSession(pin, workspaceRoot, attempt.current, {
      workspaceRoot: () => store.getState().workspace.summary?.root,
      isMounted: () => current.current,
      findOpen: (path) => findResumeSessionOpenNow(store.getState(), tabsRef.current, path),
      resolvePath: piRpcResolveSessionPath,
      captureFocus: () => captureSessionLaunchFocus(store.dispatch, store.getState),
      hasEpic: (id) =>
        store.getState().workspace.summary?.epics.some((epic) => epic.id === id) ?? false,
      select: (id) => shell.selectPiSession(id, { showSession: true }),
      start: (request) => start(request, { keepSidebarView: true }),
      pending: setPending,
      missing: () => setLookup("missing"),
      error: setError,
    });

  return { ...pinnedResumePresentation(openTab?.status, pending, lookup), error, activate };
}
