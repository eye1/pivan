import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { createSelector } from "@reduxjs/toolkit";
import { shallowEqual } from "react-redux";
import { useAppDispatch, useAppSelector, useAppStore } from "../../../store/hooks";
import type { RootState } from "../../../store/store";
import { notificationPush } from "../../../store/slices/uiPrefsSlice";
import {
  readPinnedSessions,
  savePinnedSessions,
  subscribeToPinnedSessions,
} from "../adapters/pinnedSessionsStorage";
import {
  PINNED_SESSIONS_LIMIT,
  parsePinnedSessions,
  projectOpenSessionPins,
  projectPinnedSessionGroups,
  refreshOpenSessionPins,
  togglePinnedSession,
  type PinnedSession,
} from "../domain/pinnedSessions";
import type { PiSessionTabView } from "./usePiSessionShell";

export const selectSessionPaths = createSelector(
  [(state: RootState) => state.piRpc.sessions],
  (sessions) =>
    Object.fromEntries(
      Object.entries(sessions).map(([id, session]) => [id, session.activeSessionPath ?? null]),
    ),
  { memoizeOptions: { resultEqualityCheck: shallowEqual } },
);

const selectWorkspaceRoot = (state: RootState) => state.workspace.summary?.root ?? null;

function usePinnedSessions() {
  const workspaceRoot = useAppSelector(selectWorkspaceRoot);
  const dispatch = useAppDispatch();
  const store = useAppStore();
  const snapshot = useCallback(
    () => (workspaceRoot ? readPinnedSessions(workspaceRoot) : null),
    [workspaceRoot],
  );
  const raw = useSyncExternalStore(subscribeToPinnedSessions, snapshot);
  const read = useMemo(() => parsePinnedSessions(raw, workspaceRoot ?? ""), [raw, workspaceRoot]);
  const toggle = useCallback(
    (pin: PinnedSession) => {
      if (!workspaceRoot || selectWorkspaceRoot(store.getState()) !== workspaceRoot) return;
      const current = parsePinnedSessions(readPinnedSessions(workspaceRoot), workspaceRoot);
      if (current.state !== "ready") return;
      const entries = togglePinnedSession(current.entries, pin);
      if (entries && savePinnedSessions(workspaceRoot, entries)) return;
      dispatch(
        notificationPush({
          id: "pinned-ai-sessions",
          type: "warning",
          message: entries
            ? "Could not save your AI session pins."
            : `You can pin up to ${PINNED_SESSIONS_LIMIT} AI sessions. Unpin one first.`,
          autoDismissMs: 8_000,
        }),
      );
    },
    [dispatch, store, workspaceRoot],
  );

  return { workspaceRoot, read, toggle };
}

export function useOpenSessionPins(tabs: readonly PiSessionTabView[]) {
  const { workspaceRoot, read, toggle } = usePinnedSessions();
  const paths = useAppSelector(selectSessionPaths);
  const rows = useMemo(
    () => projectOpenSessionPins(tabs, paths, workspaceRoot, read),
    [tabs, paths, workspaceRoot, read],
  );
  return { rows, toggle };
}

export function usePinnedSessionGroups(tabs: readonly PiSessionTabView[]) {
  const { workspaceRoot, read, toggle } = usePinnedSessions();
  const paths = useAppSelector(selectSessionPaths);
  const groups = useMemo(
    () => (read.state === "ready" ? projectPinnedSessionGroups(read.entries, tabs, paths) : []),
    [read, tabs, paths],
  );
  return { workspaceRoot, unavailable: read.state === "unsupported", groups, toggle };
}

export function useSyncPinnedSessionDetails(
  workspaceRoot: string | null,
  tabs: readonly PiSessionTabView[],
  paths: Readonly<Record<string, string | null>>,
) {
  useEffect(() => {
    if (!workspaceRoot) return;
    const read = parsePinnedSessions(readPinnedSessions(workspaceRoot), workspaceRoot);
    if (read.state !== "ready" || read.entries.length === 0) return;
    const entries = refreshOpenSessionPins(read.entries, tabs, paths);
    if (entries !== read.entries) savePinnedSessions(workspaceRoot, entries);
  }, [paths, tabs, workspaceRoot]);
}
