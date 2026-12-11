import { useEffect, useRef, useState } from "react";
import { useAppStore } from "../../../store/hooks";
import { piRpcResolveSessionPath } from "../../../services/piRpc";
import { captureSessionLaunchFocus } from "../../editor/state/tabsSlice";
import type { PinnedSession } from "../domain/pinnedSessions";
import { findResumeSessionOpenNow } from "./resumeSessionOpenNow";
import type { PiSessionShellContextValue, PiSessionTabView } from "./usePiSessionShell";
import { useStartOrdinaryPiSession } from "./useStartOrdinaryPiSession";

type Shell = Pick<PiSessionShellContextValue, "tabs" | "openPiSession" | "selectPiSession">;
type FileLookup = "checking" | "ready" | "missing" | "error";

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
  const inFlight = useRef(false);
  const [lookup, setLookup] = useState<FileLookup>("checking");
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

  async function activate() {
    const state = store.getState();
    if (state.workspace.summary?.root !== workspaceRoot || inFlight.current) return;
    const existing = findResumeSessionOpenNow(state, tabsRef.current, path);
    if (existing) {
      shell.selectPiSession(existing, { showSession: true });
      return;
    }
    inFlight.current = true;
    setPending(true);
    setError(null);
    const canLand = captureSessionLaunchFocus(store.dispatch, store.getState);
    const isCurrent = () =>
      current.current && store.getState().workspace.summary?.root === workspaceRoot;
    try {
      const resolved = await piRpcResolveSessionPath(path);
      if (!isCurrent()) return;
      const latest = store.getState();
      const nowOpen = findResumeSessionOpenNow(latest, tabsRef.current, path);
      if (nowOpen) {
        if (canLand()) shell.selectPiSession(nowOpen, { showSession: true });
        return;
      }
      if (resolved !== path) {
        setLookup("missing");
        return;
      }
      const epicId = latest.workspace.summary?.epics.some((epic) => epic.id === pin.epicId)
        ? pin.epicId
        : undefined;
      const started = start(
        {
          label: pin.label,
          launchIdentity: { role: pin.kind === "epic" ? "epic" : "other", epicId },
          resumeSession: {
            id:
              path
                .split("/")
                .pop()
                ?.replace(/\.jsonl$/, "") ?? path,
            path,
            label: pin.label,
            timestamp: "",
          },
          canLand,
        },
        { keepSidebarView: true },
      );
      if (!started) setError("Could not resume this session.");
    } catch (failure) {
      if (isCurrent()) setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      inFlight.current = false;
      if (isCurrent()) setPending(false);
    }
  }

  const status = open
    ? openTab.status === "error"
      ? "Open · Session error"
      : "Open"
    : pending
      ? "Resuming…"
      : lookup === "checking"
        ? "Checking…"
        : lookup === "missing"
          ? "Session file unavailable"
          : lookup === "error"
            ? "Session lookup failed"
            : "Closed";
  return {
    status,
    disabled: !open && (pending || lookup === "checking" || lookup === "missing"),
    error,
    activate,
  };
}
