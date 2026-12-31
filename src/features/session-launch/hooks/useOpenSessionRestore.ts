import { useEffect, useRef } from "react";
import { shallowEqual } from "react-redux";
import { piRpcResolveSessionPath } from "../../../services/piRpc";
import { readNativeProcessId } from "../../../services/frontendRecovery";
import { tracePerformance } from "../../../lib/performanceTrace";
import { useAppDispatch, useAppSelector, useAppStore } from "../../../store/hooks";
import type { RootState } from "../../../store/store";
import { notificationPush } from "../../../store/slices/uiPrefsSlice";
import { createRememberedSessionsTracker } from "../application/rememberedSessionsTracker";
import {
  restoreOpenSessionsOnLaunch,
  type OpenSessionRestoreLifetime,
} from "../application/openSessionRestore";
import type { TaskRestoreResult } from "../application/sessionRestore";
import {
  clearRememberedSessions,
  loadRememberedSessions,
  saveRememberedSessions,
} from "../adapters/openSessionsStorage";
import { sessionRestoreRole, type SessionRestoreTabFact } from "../domain/sessionRestore";
import { isResumeSessionOpenNow } from "./resumeSessionOpenNow";
import { usePiSessionShell } from "./usePiSessionShell";

interface SessionRuntimeFact {
  sessionId: string;
  path: string | null;
  status: string;
  ended: boolean;
  taskPath: string | null;
  runId: string | null;
}

function selectSessionRuntimeFacts(state: RootState): SessionRuntimeFact[] {
  const contextByRpcId = new Map(
    Object.values(state.harness.piRpcSessionContextByCockpitId ?? {}).map((context) => [
      context.rpcSessionId,
      context,
    ]),
  );
  return Object.values(state.piRpc.sessions).map((session) => {
    const context = contextByRpcId.get(session.sessionId);
    return {
      sessionId: session.sessionId,
      path: session.activeSessionPath ?? null,
      status: session.isRestoringSession ? "connecting" : session.status,
      ended: Boolean(session.ended),
      taskPath: context?.taskPath ?? null,
      runId: context?.runId ?? null,
    };
  });
}

function sameRuntimeFacts(a: SessionRuntimeFact[], b: SessionRuntimeFact[]) {
  return a.length === b.length && a.every((fact, index) => shallowEqual(fact, b[index]));
}

export interface OpenSessionRestoreOptions {
  restoreTask: (
    entry: { taskPath: string; runId: string },
    sendContinue: boolean,
  ) => Promise<TaskRestoreResult>;
  onSettled: (workspaceRoot: string) => void;
}

export function useOpenSessionRestore({ restoreTask, onSettled }: OpenSessionRestoreOptions) {
  const store = useAppStore();
  const dispatch = useAppDispatch();
  const { tabs, openPiSession } = usePiSessionShell();
  const enabled = useAppSelector((state) => state.uiPrefs.restoreOpenSessions);
  const workspaceRoot = useAppSelector((state) => state.workspace.summary?.root ?? null);
  const runtimeFacts = useAppSelector(selectSessionRuntimeFacts, sameRuntimeFacts);

  const tabsRef = useRef(tabs);
  const openRef = useRef(openPiSession);
  const restoreTaskRef = useRef(restoreTask);
  const startsRef = useRef<Promise<unknown>[]>([]);
  const latest = useRef<{ workspaceRoot: string | null; enabled: boolean } | null>(null);
  const lifetimeRef = useRef<OpenSessionRestoreLifetime>({
    initialization: null,
    coldRestoreSpent: false,
    tracker: null,
  });
  const factsRef = useRef<SessionRestoreTabFact[]>([]);

  useEffect(() => {
    tabsRef.current = tabs;
    openRef.current = openPiSession;
    restoreTaskRef.current = restoreTask;
    latest.current = { workspaceRoot, enabled };
    const byId = new Map(runtimeFacts.map((fact) => [fact.sessionId, fact]));
    factsRef.current = tabs.map((tab) => {
      const runtime = byId.get(tab.sessionId);
      return {
        sessionId: tab.sessionId,
        label: tab.label,
        path: runtime?.path || tab.resumeSessionPath || null,
        role: sessionRestoreRole(tab),
        status: runtime?.status ?? "disconnected",
        ended: runtime?.ended ?? false,
        taskPath: runtime?.taskPath ?? null,
        runId: runtime?.runId ?? null,
      };
    });
    lifetimeRef.current.tracker?.update(factsRef.current);
  });

  useEffect(() => {
    const lifetime = lifetimeRef.current;
    return () => {
      latest.current = null;
      lifetime.tracker?.dispose();
      lifetime.tracker = null;
    };
  }, []);

  useEffect(() => {
    void restoreOpenSessionsOnLaunch({ workspaceRoot, enabled }, lifetimeRef.current, {
      selection: () => latest.current,
      readNativeId: readNativeProcessId,
      load: loadRememberedSessions,
      save: saveRememberedSessions,
      clear: clearRememberedSessions,
      createTracker: ({ workspaceRoot: root, backendId, entries }) =>
        createRememberedSessionsTracker(
          { workspaceRoot: root, backendId, stored: entries },
          {
            save: saveRememberedSessions,
            schedule: (run, delayMs) => {
              const timer = setTimeout(run, delayMs);
              return () => clearTimeout(timer);
            },
          },
        ),
      facts: () => factsRef.current,
      schedule: (run, delayMs) => void setTimeout(run, delayMs),
      resolveHistory: piRpcResolveSessionPath,
      isOpen: (path) => isResumeSessionOpenNow(store.getState(), tabsRef.current, path),
      openHistory: (resumeSession, sendContinue) => {
        let started!: (accepted: boolean) => void;
        const start = new Promise<boolean>((resolve) => (started = resolve));
        const id = openRef.current({
          label: resumeSession.label,
          resumeSession,
          restore: { sendContinue },
          onInitialPromptResult: started,
        });
        if (id) startsRef.current.push(start);
        return id;
      },
      openTask: (entry, sendContinue) =>
        restoreTaskRef.current({ taskPath: entry.taskPath!, runId: entry.runId! }, sendContinue),
      trace: (outcome) =>
        tracePerformance("sessionRestore", {
          kind: outcome.entry.kind,
          status: outcome.status,
          ...(outcome.status === "skipped"
            ? { reason: outcome.reason }
            : { continueRequested: outcome.continueRequested }),
        }),
      settled: (root) => void Promise.all(startsRef.current.splice(0)).then(() => onSettled(root)),
      warn: (message) =>
        dispatch(
          notificationPush({
            id: "open-session-restore",
            type: "warning",
            message,
            autoDismissMs: 20_000,
          }),
        ),
    });
  }, [dispatch, enabled, onSettled, store, workspaceRoot]);
}
