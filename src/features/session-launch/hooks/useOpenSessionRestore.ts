import { useEffect, useRef } from "react";
import { shallowEqual } from "react-redux";
import { piRpcResolveSessionPath } from "../../../services/piRpc";
import { readNativeProcessId } from "../../../services/frontendRecovery";
import { tracePerformance } from "../../../lib/performanceTrace";
import { useAppDispatch, useAppSelector, useAppStore } from "../../../store/hooks";
import type { RootState } from "../../../store/store";
import { notificationPush } from "../../../store/slices/uiPrefsSlice";
import {
  createRememberedSessionsTracker,
  type RememberedSessionsTracker,
} from "../application/rememberedSessionsTracker";
import {
  clearRememberedSessions,
  loadRememberedSessions,
  saveRememberedSessions,
} from "../adapters/openSessionsStorage";
import { runSessionRestore, type SessionRestoreOutcome } from "../application/sessionRestore";
import {
  REMEMBERED_SESSIONS_VERSION,
  isColdStart,
  planSessionRestore,
  sessionRestoreRole,
  type SessionRestoreTabFact,
} from "../domain/sessionRestore";
import { isResumeSessionOpenNow } from "./resumeSessionOpenNow";
import { usePiSessionShell } from "./usePiSessionShell";

const SETTLE_AFTER_RECOVERY_MS = 20_000;
const NOTICE_ID = "open-session-restore";

interface SessionRuntimeFact {
  sessionId: string;
  path: string | null;
  status: string;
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
  ) => Promise<string | null>;
}

function summarize(outcomes: readonly SessionRestoreOutcome[]) {
  const restored = outcomes.filter((outcome) => outcome.status === "restored").length;
  const skipped = outcomes.filter(
    (outcome): outcome is Extract<SessionRestoreOutcome, { status: "skipped" }> =>
      outcome.status === "skipped" && outcome.reason !== "already open",
  );
  return { restored, skipped };
}

export function useOpenSessionRestore({ restoreTask }: OpenSessionRestoreOptions) {
  const store = useAppStore();
  const dispatch = useAppDispatch();
  const { tabs, openPiSession } = usePiSessionShell();
  const enabled = useAppSelector((state) => state.uiPrefs.restoreOpenSessions);
  const workspaceRoot = useAppSelector((state) => state.workspace.summary?.root ?? null);
  const runtimeFacts = useAppSelector(selectSessionRuntimeFacts, sameRuntimeFacts);

  const tabsRef = useRef(tabs);
  const openRef = useRef(openPiSession);
  const restoreTaskRef = useRef(restoreTask);
  const latest = useRef({ workspaceRoot, enabled });
  const trackerRef = useRef<{ root: string; tracker: RememberedSessionsTracker } | null>(null);
  const initializedFor = useRef<string | null>(null);
  const coldRestoreSpent = useRef(false);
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
        taskPath: runtime?.taskPath ?? null,
        runId: runtime?.runId ?? null,
      };
    });
    trackerRef.current?.tracker.update(factsRef.current);
  });

  useEffect(
    () => () => {
      trackerRef.current?.tracker.dispose();
      trackerRef.current = null;
    },
    [],
  );

  useEffect(() => {
    if (!workspaceRoot) return;
    if (!enabled) {
      trackerRef.current?.tracker.dispose();
      trackerRef.current = null;
      initializedFor.current = null;
      clearRememberedSessions(workspaceRoot);
      return;
    }
    if (initializedFor.current === workspaceRoot) return;
    initializedFor.current = workspaceRoot;
    const root = workspaceRoot;
    const isCurrent = () =>
      latest.current.enabled &&
      latest.current.workspaceRoot === root &&
      trackerRef.current?.root === root;

    void (async () => {
      let backendId: string;
      try {
        backendId = await readNativeProcessId();
      } catch {
        initializedFor.current = null;
        return;
      }
      if (latest.current.workspaceRoot !== root || !latest.current.enabled) return;

      const read = loadRememberedSessions(root);
      if (read.state === "unsupported") {
        dispatch(
          notificationPush({
            id: NOTICE_ID,
            type: "warning",
            message: `Open AI sessions were not restored: ${read.reason}.`,
            autoDismissMs: 20_000,
          }),
        );
      }
      const stored = read.state === "ready" ? read.record.entries : [];
      const cold =
        !coldRestoreSpent.current && read.state === "ready" && isColdStart(read.record, backendId);
      coldRestoreSpent.current = true;
      saveRememberedSessions({
        version: REMEMBERED_SESSIONS_VERSION,
        workspaceRoot: root,
        backendId,
        entries: stored,
      });
      trackerRef.current?.tracker.dispose();
      const tracker = createRememberedSessionsTracker(
        { workspaceRoot: root, backendId, stored },
        {
          save: saveRememberedSessions,
          schedule: (run, delayMs) => {
            const timer = setTimeout(run, delayMs);
            return () => clearTimeout(timer);
          },
        },
      );
      const current = { root, tracker };
      trackerRef.current = current;
      tracker.update(factsRef.current);

      if (!cold) {
        if (stored.length > 0) {
          setTimeout(() => {
            if (trackerRef.current !== current) return;
            const open = new Set(
              factsRef.current.flatMap((fact) => (fact.path ? [fact.path] : [])),
            );
            tracker.markObserved(
              stored.map((entry) => entry.path).filter((path) => !open.has(path)),
            );
            tracker.flush();
          }, SETTLE_AFTER_RECOVERY_MS);
        }
        return;
      }

      const state = store.getState();
      const openPaths = new Set(
        stored
          .map((entry) => entry.path)
          .filter((path) => isResumeSessionOpenNow(state, tabsRef.current, path)),
      );
      const steps = planSessionRestore({ enabled: true, entries: stored, openPaths });
      const outcomes = await runSessionRestore(steps, {
        isCurrent,
        fileAvailable: async (path) => (await piRpcResolveSessionPath(path)) === path,
        isOpen: (path) => isResumeSessionOpenNow(store.getState(), tabsRef.current, path),
        openSession: async (entry, sendContinue) => {
          const started = openRef.current({
            resumeSession: {
              id:
                entry.path
                  .split("/")
                  .pop()
                  ?.replace(/\.jsonl$/, "") ?? entry.path,
              path: entry.path,
              label: entry.label,
              timestamp: "",
            },
            restore: { sendContinue },
          });
          return started ? null : "no workspace is open";
        },
        openTask: (entry, sendContinue) =>
          restoreTaskRef.current({ taskPath: entry.taskPath!, runId: entry.runId! }, sendContinue),
      });
      for (const outcome of outcomes) {
        tracePerformance("sessionRestore", {
          kind: outcome.entry.kind,
          status: outcome.status,
          ...(outcome.status === "skipped"
            ? { reason: outcome.reason }
            : { continueRequested: outcome.continueRequested }),
        });
      }
      if (trackerRef.current !== current) return;
      tracker.markObserved(
        outcomes.filter((outcome) => outcome.status === "skipped").map((o) => o.entry.path),
      );
      tracker.flush();
      const { restored, skipped } = summarize(outcomes);
      if (skipped.length > 0) {
        const named = skipped
          .slice(0, 3)
          .map((outcome) => `${outcome.entry.label} (${outcome.reason})`)
          .join("; ");
        const more = skipped.length > 3 ? ` and ${skipped.length - 3} more` : "";
        dispatch(
          notificationPush({
            id: NOTICE_ID,
            type: "warning",
            message: `Restored ${restored} AI session${restored === 1 ? "" : "s"}. Skipped ${skipped.length}: ${named}${more}.`,
            autoDismissMs: 20_000,
          }),
        );
      }
    })();
  }, [dispatch, enabled, store, workspaceRoot]);
}
