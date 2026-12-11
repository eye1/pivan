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
import { resumePathForTab } from "../domain/resumeAvailability";
import {
  PINNED_SESSIONS_LIMIT,
  parsePinnedSessions,
  pinnableSession,
  togglePinnedSession,
  type PinnedSession,
} from "../domain/pinnedSessions";
import type { PiSessionTabView } from "./usePiSessionShell";

const selectSessionPaths = createSelector(
  [(state: RootState) => state.piRpc.sessions],
  (sessions) =>
    Object.fromEntries(
      Object.entries(sessions).map(([id, session]) => [id, session.activeSessionPath ?? null]),
    ),
  { memoizeOptions: { resultEqualityCheck: shallowEqual } },
);

const selectWorkspaceRoot = (state: RootState) => state.workspace.summary?.root ?? null;

export function useSessionPathsByTab(tabs: readonly PiSessionTabView[]) {
  const paths = useAppSelector(selectSessionPaths);
  return useMemo(
    () =>
      new Map(
        tabs.flatMap((tab) => {
          const path = resumePathForTab(tab, paths[tab.sessionId]);
          return path ? [[tab.sessionId, path] as const] : [];
        }),
      ),
    [tabs, paths],
  );
}

export function usePinnedSessions() {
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

export function useSyncPinnedSessionLabels(
  workspaceRoot: string | null,
  tabs: readonly PiSessionTabView[],
  paths: Readonly<Record<string, string | null>>,
) {
  useEffect(() => {
    if (!workspaceRoot) return;
    const read = parsePinnedSessions(readPinnedSessions(workspaceRoot), workspaceRoot);
    if (read.state !== "ready" || read.entries.length === 0) return;
    const openPins = new Map(
      tabs.flatMap((tab) => {
        const path = resumePathForTab(tab, paths[tab.sessionId]);
        const pin = pinnableSession(tab.displayRole ?? "other", path, tab.label);
        return pin ? [[pin.path, pin.label] as const] : [];
      }),
    );
    const entries = read.entries.map((pin) => {
      const label = openPins.get(pin.path);
      return label === undefined || label === pin.label ? pin : { ...pin, label };
    });
    if (entries.some((pin, index) => pin !== read.entries[index])) {
      savePinnedSessions(workspaceRoot, entries);
    }
  }, [paths, tabs, workspaceRoot]);
}
