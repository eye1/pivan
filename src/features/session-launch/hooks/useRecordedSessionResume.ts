import { useCallback, useEffect, useRef, useState } from "react";
import { useStore } from "react-redux";
import { piRpcResolveSessionPath } from "../../../services/piRpc";
import { useAppSelector } from "../../../store/hooks";
import type { RootState } from "../../../store/store";
import { openResumeSessionPaths } from "../domain/resumeAvailability";
import { isResumeSessionOpenNow } from "./resumeSessionOpenNow";
import type { PiSessionShellContextValue } from "./usePiSessionShell";
import { useStartOrdinaryPiSession } from "./useStartOrdinaryPiSession";

type Shell = Pick<PiSessionShellContextValue, "tabs" | "openPiSession">;

export type RecordedSessionResume =
  | { status: "available"; resume: () => void; error: string | null }
  | { status: "unavailable"; reason: string; error: string | null };

type FileLookup =
  { path: string; state: "available" | "missing" | "error" } | { path: string; state: "checking" };

const OPEN_REASON = "Already open";
const MISSING_REASON = "Session file unavailable";

/**
 * Resume one recorded history file with the same ordinary selected-history launch as
 * New AI Session → Resume. Identity is the exact file path; availability is the
 * existing-file lookup plus current open-tab membership, rechecked at the click and
 * after the async lookup. It never starts or reopens a task.
 */
export function useRecordedSessionResume(
  sessionPath: string | null | undefined,
  shell: Shell,
  label: string | null | undefined,
): RecordedSessionResume {
  const store = useStore<RootState>();
  const rpcSessions = useAppSelector((state) => state.piRpc.sessions);
  const startOrdinaryPiSession = useStartOrdinaryPiSession(shell.openPiSession);
  const path = sessionPath?.trim() || null;
  const open = path ? openResumeSessionPaths(shell.tabs, rpcSessions).has(path) : false;
  const [lookup, setLookup] = useState<FileLookup | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One identity generation per exact file; stale async work is dropped, never applied.
  const generation = useRef(0);
  const pendingRef = useRef(false);
  const tabsRef = useRef(shell.tabs);
  useEffect(() => {
    tabsRef.current = shell.tabs;
  }, [shell.tabs]);
  useEffect(
    () => () => {
      generation.current += 1;
    },
    [],
  );

  useEffect(() => {
    generation.current += 1;
    pendingRef.current = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- A different recorded file invalidates the previous lookup, pending launch and error immediately.
    setPending(false);
    setError(null);
    if (!path || open) {
      setLookup(null);
      return;
    }
    const current = generation.current;
    setLookup({ path, state: "checking" });
    piRpcResolveSessionPath(path).then(
      (resolved) => {
        if (current !== generation.current) return;
        setLookup({ path, state: resolved === path ? "available" : "missing" });
      },
      () => {
        if (current === generation.current) setLookup({ path, state: "error" });
      },
    );
  }, [path, open]);

  const resume = useCallback(() => {
    if (!path || pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setError(null);
    const current = generation.current;
    const workspaceRoot = store.getState().workspace.summary?.root;
    const isCurrent = () =>
      current === generation.current && store.getState().workspace.summary?.root === workspaceRoot;
    void (async () => {
      try {
        const resolved = await piRpcResolveSessionPath(path);
        if (!isCurrent()) return;
        if (resolved !== path) throw new Error("The recorded session file is no longer available.");
        if (isResumeSessionOpenNow(store.getState(), tabsRef.current, path))
          throw new Error("This session is already open.");
        const started = startOrdinaryPiSession({
          resumeSession: {
            id:
              path
                .split("/")
                .pop()
                ?.replace(/\.jsonl$/, "") ?? path,
            path,
            label: label?.trim() || path.split("/").pop() || path,
            timestamp: "",
          },
        });
        if (!started) throw new Error("Open a workspace to resume an AI session.");
      } catch (failure) {
        if (isCurrent()) setError(failure instanceof Error ? failure.message : String(failure));
      } finally {
        // Success leaves the new tab as the open-membership reason; an invalidated launch is reset above.
        if (current === generation.current) {
          pendingRef.current = false;
          setPending(false);
        }
      }
    })();
  }, [label, path, startOrdinaryPiSession, store]);

  if (!path) return { status: "unavailable", reason: MISSING_REASON, error };
  if (open) return { status: "unavailable", reason: OPEN_REASON, error };
  if (pending) return { status: "unavailable", reason: "Resuming…", error };
  const current = lookup?.path === path ? lookup : null;
  if (!current || current.state === "checking")
    return { status: "unavailable", reason: "Checking…", error };
  if (current.state === "missing") return { status: "unavailable", reason: MISSING_REASON, error };
  if (current.state === "error")
    return { status: "unavailable", reason: "Session lookup failed", error };
  return { status: "available", resume, error };
}
