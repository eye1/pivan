import type { AppDispatch, RootState } from "../store/store";
import {
  beginFrontendRecovery,
  listFrontendRecovery,
  attachFrontendRecovery,
  saveFrontendRecovery,
  captureRecoveryEffectsFence,
  type RecoveryEffectsFence,
  type RecoveryCheckpoint,
  type RecoverySession,
} from "../services/frontendRecovery";
import { bufferPiRecovery } from "../services/piRpcEvents";
import { piRpcSlice } from "../features/session-interaction/state/piRpcSlice";
import { harnessSlice } from "../store/slices/harnessSlice";
import { sessionsSlice } from "../store/slices/sessionsSlice";
import { selectionSlice } from "../features/workspace/state/selectionSlice";
import { recentsSlice } from "../features/editor/state/recentsSlice";
import { tabsSlice } from "../features/editor/state/tabsSlice";
import { uiPrefsSlice } from "../store/slices/uiPrefsSlice";
import { publishResumedSessionHistory } from "../store/thunks/piResumeSessionThunks";
import { loadCockpitContent } from "../store/thunks/harnessThunks";
import { LIVE_COCKPIT_TAB_ID } from "../shared/editorTabs";
import { captureSessionTiming, validTimingBaseline } from "../shared/piSessionTiming";
import { normalizeSessionUsage } from "../shared/piSessionStatus";

type RecoverySeed = {
  running: boolean;
  compacting: boolean;
  questionPending: boolean;
  executingTools: string[];
  receiptFence: RecoveryEffectsFence;
  release: () => void;
};
type Store = {
  getState: () => RootState;
  dispatch: AppDispatch;
  subscribe: (listener: () => void) => () => void;
};
const pending = new Map<string, (isCurrent: () => boolean) => Promise<RecoverySeed>>();
import {
  markRecoveredSession,
  forgetRecoveredSession,
  clearRecoveredSessions,
  recoveredSessionIds,
  retainRecoveryEffectsFence,
} from "./recoveryIdentity";
let surface: RecoveryCheckpoint["surface"] = "kanban";
let surfaceChanged: (() => void) | undefined;
let surfaceIntent = 0;
export function noteRecoverySurfaceIntent() {
  surfaceIntent += 1;
}

export function reportRecoverySurface(value: RecoveryCheckpoint["surface"]) {
  if (surface === value) return;
  surface = value;
  surfaceChanged?.();
}
export const sessionRecovery = (id: string) => pending.get(id);

/** App lifetime only. Feature owners consume explicit prior intent or native facts. */
export function startFrontendRecovery(store: Store) {
  let generation = 0;
  let scopeStartedAt = Date.now();
  let root: string | null = null;
  let ready = false;
  let revision = 0;
  let lease: Awaited<ReturnType<typeof beginFrontendRecovery>>["lease"] | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  let savedInputs: unknown[] = [];
  const releases = new Set<() => void>();
  const warn = (message: string) =>
    store.dispatch(
      uiPrefsSlice.actions.notificationPush({
        id: `frontend-recovery-${generation}`,
        type: "warning",
        message,
      }),
    );
  const snapshot = (): RecoveryCheckpoint => {
    const state = store.getState();
    const id = state.harness.liveCockpitSessionId;
    const checkpoint: RecoveryCheckpoint = {
      schemaVersion: 1,
      epicId: state.selection.epicId,
      taskPath: state.selection.taskPath,
      sessionId: id === null ? null : (state.harness.piRpcSessionIdByCockpitId[id] ?? null),
      surface,
      sidebarView: state.uiPrefs.sidebarView,
      filesSubtab: state.uiPrefs.filesSubtab,
      cockpitPanel: state.uiPrefs.activeCockpitRailPanel,
      timings: Object.values(state.piRpc.sessions)
        .filter(
          (session) => session.isConnected && session.activeSessionPath && session.sessionTiming,
        )
        .slice(0, 64)
        .flatMap((session) => {
          const baseline = captureSessionTiming(
            session.sessionTiming!,
            session.sessionId,
            session.activeSessionPath!,
            Date.now(),
            session.responseMeasurement?.measurement.generation ?? 0,
          );
          return baseline ? [baseline] : [];
        }),
      recents: state.recents.entries,
    };
    // Native validation is authoritative; trim optional numeric coverage before
    // submission rather than disabling navigation capture for many long paths.
    while (
      checkpoint.timings?.length &&
      new TextEncoder().encode(JSON.stringify(checkpoint)).length > 262_144
    )
      checkpoint.timings.pop();
    return checkpoint;
  };
  const schedule = () => {
    if (!ready || !lease || timer || disposed) return;
    const scope = generation;
    timer = setTimeout(() => {
      timer = undefined;
      if (!ready || !lease || scope !== generation || disposed) return;
      // Bounded leading-window coalescing: continuous changes still capture every 250 ms.
      void saveFrontendRecovery(lease, ++revision, snapshot()).catch(() => {
        if (scope !== generation || disposed) return;
        ready = false;
        warn("Frontend recovery checkpoint could not be saved. Native sessions are unchanged.");
      });
    }, 250);
  };

  const begin = async (workspaceRoot: string, scope: number) => {
    const current = () =>
      !disposed &&
      scope === generation &&
      store.getState().workspace.summary?.root === workspaceRoot;
    const {
      selection: initialSelection,
      tabs: { activationRequestId: initialActivation },
      harness: { liveCockpitSessionId: initialLive },
      recents: { entries: initialRecents },
    } = store.getState();
    const initialFileIntent = store.getState().uiPrefs.fileBrowserIntentGeneration;
    const initialPanelIntent = store.getState().uiPrefs.cockpitPanelIntentGeneration;
    const initialSurface = surface;
    const initialSurfaceIntent = surfaceIntent;
    try {
      const bootstrap = await beginFrontendRecovery();
      if (!current() || bootstrap.workspaceRoot !== workspaceRoot) return;
      lease = bootstrap.lease;
      const inventory = await listFrontendRecovery(bootstrap.lease);
      if (!current()) return;
      const results = await Promise.allSettled(
        inventory.map(async (session: RecoverySession) => {
          const { sessionId, cockpitSessionId, context } = session;
          if (store.getState().harness.piRpcSessionIdByCockpitId[cockpitSessionId] === sessionId)
            return;
          const buffer = await bufferPiRecovery(sessionId);
          releases.add(buffer.dispose);
          if (!current()) {
            buffer.dispose();
            return;
          }
          markRecoveredSession(sessionId);
          // Remounts remain fail-closed even when the first attachment fails.
          retainRecoveryEffectsFence(sessionId, { publications: [], ready: [], unavailable: true });
          let resolve!: () => void;
          let reject!: (error: unknown) => void;
          const done = new Promise<void>((yes, no) => {
            resolve = yes;
            reject = no;
          });
          let expired = false;
          let released = false;
          const cancel = () => {
            expired = true;
            buffer.dispose();
            pending.delete(sessionId);
            clearTimeout(deadline);
            releases.delete(cancel);
            reject(new Error("Session listeners did not finish recovery"));
          };
          const deadline = setTimeout(cancel, 15_000);
          releases.add(cancel);
          let request: ReturnType<typeof attachFrontendRecovery> | undefined;
          pending.set(sessionId, async (mounted) => {
            try {
              request ??= attachFrontendRecovery(bootstrap.lease, sessionId);
              const attachment = await request;
              if (expired || !current() || !mounted())
                throw new Error("Obsolete frontend attachment");
              const receiptFence = await captureRecoveryEffectsFence(sessionId).catch(
                () => ({ publications: [], ready: [], unavailable: true }) as RecoveryEffectsFence,
              );
              if (
                expired ||
                !current() ||
                !mounted() ||
                store.getState().harness.piRpcSessionIdByCockpitId[cockpitSessionId] !== sessionId
              ) {
                throw new Error("Obsolete frontend attachment");
              }
              retainRecoveryEffectsFence(sessionId, receiptFence);
              if (
                receiptFence.unavailable ||
                receiptFence.ready.length > 0 ||
                receiptFence.publications.length > 0
              )
                store.dispatch(
                  piRpcSlice.actions.sessionDiagnostic({
                    sessionId,
                    message:
                      "Pre-reset publication and implementation handoffs were not replayed. Inspect the existing task before any explicit start.",
                  }),
                );
              const runtime = attachment.runtime;
              publishResumedSessionHistory({
                dispatch: store.dispatch,
                rpcSessionId: sessionId,
                cockpitSessionId,
                history: attachment.history,
                workspaceRoot,
              });
              // Native current facts are sampled at the original-entry fence. The
              // preceding runtime metadata read may predate a completed settlement.
              const compacting = attachment.compacting;
              const running =
                attachment.running ||
                compacting ||
                attachment.tools.length > 0 ||
                attachment.question !== null;
              store.dispatch(
                piRpcSlice.actions.recoveryLiveFactsApplied({
                  sessionId,
                  running,
                  compacting,
                  tools: attachment.tools.map((tool) => tool.toolCallId),
                  question: attachment.question,
                }),
              );
              store.dispatch(
                piRpcSlice.actions.sessionStatusSnapshotUpdated({
                  sessionId,
                  currentModel: runtime.model
                    ? `${runtime.model.provider}/${runtime.model.id}`
                    : null,
                  contextWindow: runtime.model?.contextWindow ?? null,
                  currentThinkingLevel: runtime.thinkingLevel ?? null,
                }),
              );
              if (runtime.sessionName)
                store.dispatch(
                  harnessSlice.actions.piRpcSessionLabelChanged({
                    cockpitSessionId,
                    label: runtime.sessionName,
                  }),
                );
              for (const block of attachment.partial?.content ?? []) {
                if (block.type === "text" && block.text)
                  store.dispatch(piRpcSlice.actions.textReceived({ sessionId, delta: block.text }));
                if (block.type === "thinking" && block.thinking)
                  store.dispatch(
                    piRpcSlice.actions.thinkingReceived({ sessionId, delta: block.thinking }),
                  );
              }
              return {
                running,
                compacting,
                questionPending: attachment.question !== null,
                executingTools: attachment.tools.map((tool) => tool.toolCallId),
                receiptFence,
                release: () => {
                  if (released || expired || !current() || !mounted())
                    throw new Error("Obsolete frontend attachment");
                  released = true;
                  // Complete path restoration before publishing matching snapshot facts.
                  // Seed before releasing newer buffered events; their sequence wins.
                  store.dispatch(piRpcSlice.actions.sessionRestorationCompleted(sessionId));
                  const path = store.getState().piRpc.sessions[sessionId]?.activeSessionPath;
                  if (path === runtime.sessionFile) {
                    const stats = attachment.stats;
                    if (
                      stats === null ||
                      (stats &&
                        (stats.sessionFile !== path ||
                          (runtime.sessionId && stats.sessionId !== runtime.sessionId)))
                    )
                      store.dispatch(
                        piRpcSlice.actions.sessionDiagnostic({
                          sessionId,
                          message:
                            "Recovered session statistics are unavailable or belong to another saved session; ordinary matching refreshes remain enabled.",
                        }),
                      );
                    if (
                      stats?.sessionFile === path &&
                      (!runtime.sessionId || stats.sessionId === runtime.sessionId)
                    ) {
                      store.dispatch(
                        piRpcSlice.actions.sessionUsageReceived({
                          sessionId,
                          sessionPath: path,
                          sessionUsage: normalizeSessionUsage(stats.tokens),
                        }),
                      );
                      if (
                        typeof stats.cost === "number" &&
                        Number.isFinite(stats.cost) &&
                        stats.cost >= 0
                      )
                        store.dispatch(
                          piRpcSlice.actions.sessionStatusSnapshotUpdated({
                            sessionId,
                            sessionCost: stats.cost,
                          }),
                        );
                    }
                    const measurement = attachment.measurement;
                    if (measurement && measurement.callStatistics?.sessionPath === path)
                      store.dispatch(
                        piRpcSlice.actions.responseMeasurementReceived({
                          sessionId,
                          measurement,
                          receivedAt: Date.now(),
                        }),
                      );
                    const baseline = bootstrap.checkpoint?.timings?.find(
                      (item) => item.sessionId === sessionId && item.sessionPath === path,
                    );
                    if (
                      baseline &&
                      validTimingBaseline(baseline) &&
                      baseline.generation === measurement?.generation
                    )
                      store.dispatch(piRpcSlice.actions.recoveryTimingApplied(baseline));
                  }
                  buffer.release(attachment.sequence);
                  releases.delete(buffer.dispose);
                  pending.delete(sessionId);
                  clearTimeout(deadline);
                  releases.delete(cancel);
                  resolve();
                },
              };
            } catch (error) {
              if (current() && mounted()) {
                buffer.dispose();
                pending.delete(sessionId);
                clearTimeout(deadline);
                releases.delete(cancel);
                store.dispatch(
                  piRpcSlice.actions.sessionDiagnostic({
                    sessionId,
                    message:
                      "Live session recovery is incomplete; no worker was restarted or prompted.",
                  }),
                );
                reject(error);
              }
              throw error;
            }
          });
          const workspace = store.getState().workspace.summary;
          const epic = workspace?.epics.find((epic) =>
            epic.tasks.some((task) => task.path === context?.taskPath),
          );
          const task = epic?.tasks.find((task) => task.path === context?.taskPath);
          store.dispatch(piRpcSlice.actions.sessionConnecting(sessionId));
          store.dispatch(piRpcSlice.actions.sessionRestorationStarted(sessionId));
          store.dispatch(sessionsSlice.actions.sessionCreated(cockpitSessionId));
          store.dispatch(
            harnessSlice.actions.piRpcSessionRegistered({
              cockpitSessionId,
              rpcSessionId: sessionId,
              context:
                task && epic
                  ? {
                      taskPath: task.path,
                      taskId: task.id,
                      taskSlug: task.slug,
                      epicId: epic.id,
                      runId: null,
                    }
                  : null,
            }),
          );
          if (task) {
            store.dispatch(
              sessionsSlice.actions.taskRemembered({
                sessionId: cockpitSessionId,
                taskPath: task.path,
              }),
            );
            void store.dispatch(loadCockpitContent({ sessionId: cockpitSessionId }));
          }
          await done;
        }),
      );
      if (!current()) return;
      if (results.some((result) => result.status === "rejected"))
        warn(
          "Some live sessions could not be fully recovered. No session was restarted; inspect its recovery diagnostic.",
        );
      const checkpoint = bootstrap.checkpoint;
      const state = store.getState();
      const untouched =
        state.selection === initialSelection &&
        state.tabs.activationRequestId === initialActivation &&
        state.harness.liveCockpitSessionId === initialLive &&
        surface === initialSurface &&
        surfaceIntent === initialSurfaceIntent;
      if (checkpoint && untouched) {
        const epic = state.workspace.summary?.epics.find((epic) => epic.id === checkpoint.epicId);
        const task = epic?.tasks.find((task) => task.path === checkpoint.taskPath);
        store.dispatch(
          selectionSlice.actions.recoveryIntentApplied({
            epicId: epic?.id ?? null,
            taskPath: task?.path ?? null,
          }),
        );
        const selected = inventory.find(
          (item) =>
            item.sessionId === checkpoint.sessionId &&
            store.getState().piRpc.sessions[item.sessionId]?.isConnected,
        );
        store.dispatch(harnessSlice.actions.liveSessionChanged(selected?.cockpitSessionId ?? null));
        surface = checkpoint.surface === "cockpit" && !selected ? "kanban" : checkpoint.surface;
        if (surface === "editor") store.dispatch(tabsSlice.actions.editorOpened());
        if (surface === "cockpit" && selected) {
          store.dispatch(uiPrefsSlice.actions.cockpitShown());
          store.dispatch(tabsSlice.actions.tabActivated(LIVE_COCKPIT_TAB_ID));
        }
      }
      if (checkpoint) {
        const prefs = store.getState().uiPrefs;
        const filesUntouched = prefs.fileBrowserIntentGeneration === initialFileIntent;
        const panelUntouched = prefs.cockpitPanelIntentGeneration === initialPanelIntent;
        const sidebarView =
          checkpoint.sidebarView &&
          ["project", "tasks", "diff", "pi-sessions"].includes(checkpoint.sidebarView)
            ? checkpoint.sidebarView
            : undefined;
        const filesSubtab =
          checkpoint.filesSubtab && ["workspace", "sources"].includes(checkpoint.filesSubtab)
            ? checkpoint.filesSubtab
            : undefined;
        const cockpitPanel =
          checkpoint.cockpitPanel &&
          [
            "session",
            "general",
            "checklist",
            "trace",
            "friction",
            "smoke-screenshots",
            "plan",
            "tech-spec",
            "diff",
            "git",
            "ai",
            "details",
          ].includes(checkpoint.cockpitPanel)
            ? checkpoint.cockpitPanel
            : undefined;
        // Apply after selection restoration; do not replay click/toggle actions.
        store.dispatch(
          uiPrefsSlice.actions.recoveryTabsApplied({
            ...(filesUntouched ? { sidebarView, filesSubtab } : {}),
            ...(panelUntouched ? { cockpitPanel } : {}),
          }),
        );
      }
      if (checkpoint && store.getState().recents.entries === initialRecents)
        store.dispatch(recentsSlice.actions.recoveryIntentApplied(checkpoint.recents));
      ready = results.every((result) => result.status === "fulfilled");
      schedule();
    } catch {
      if (current())
        warn(
          "Frontend recovery is unavailable. Existing native work was left untouched; no replacement sessions were started.",
        );
    }
  };

  const changed = () => {
    const state = store.getState();
    const nextRoot = state.workspace.summary?.root ?? null;
    if (nextRoot !== root) {
      const previousRoot = root;
      root = nextRoot;
      generation += 1;
      scopeStartedAt = Date.now();
      ready = false;
      lease = null;
      revision = 0;
      if (timer) clearTimeout(timer);
      timer = undefined;
      releases.forEach((release) => release());
      releases.clear();
      pending.clear();
      if (previousRoot) {
        for (const id of Array.from(recoveredSessionIds())) {
          const registration = Object.entries(state.harness.piRpcSessionIdByCockpitId).find(
            ([, rpcId]) => rpcId === id,
          );
          forgetRecoveredSession(id);
          if (registration) {
            store.dispatch(harnessSlice.actions.piRpcSessionUnregistered(Number(registration[0])));
            store.dispatch(sessionsSlice.actions.sessionRemoved(Number(registration[0])));
            store.dispatch(piRpcSlice.actions.sessionRemoved(id));
          }
        }
        store.dispatch(recentsSlice.actions.recoveryIntentApplied([]));
      }
      if (root) void begin(root, generation);
    }
    const inputs = [
      state.selection,
      state.recents.entries,
      state.harness.liveCockpitSessionId,
      state.tabs.activeTabId,
      state.uiPrefs.sidebarView,
      state.uiPrefs.filesSubtab,
      state.uiPrefs.activeCockpitRailPanel,
      ...Object.values(state.piRpc.sessions)
        .slice(0, 64)
        .map((session) => session.sessionTiming),
    ];
    if (
      inputs.length !== savedInputs.length ||
      inputs.some((value, index) => value !== savedInputs[index])
    ) {
      savedInputs = inputs;
      schedule();
    }
    for (const id of recoveredSessionIds()) {
      if (!Object.values(state.harness.piRpcSessionIdByCockpitId).includes(id) && !pending.has(id))
        forgetRecoveredSession(id);
    }
  };
  // Capture known open observations independently of rendering or token arrival.
  // This is a bounded local checkpoint cadence, never provider polling or a fact clock.
  const coverageTimer = setInterval(() => {
    if (!ready) return;
    if (
      Object.values(store.getState().piRpc.sessions).some(
        (session) =>
          session.isConnected &&
          session.activeSessionPath &&
          session.responseMeasurement?.measurement.generation &&
          session.sessionTiming &&
          (session.sessionTiming.pendingIdle ||
            (session.sessionTiming.phase && session.sessionTiming.phase !== "idle")),
      )
    )
      schedule();
  }, 1000);
  surfaceChanged = schedule;
  const unsubscribe = store.subscribe(changed);
  changed();
  const dispose = () => {
    disposed = true;
    generation += 1;
    unsubscribe();
    clearInterval(coverageTimer);
    if (timer) clearTimeout(timer);
    releases.forEach((release) => release());
    releases.clear();
    pending.clear();
    clearRecoveredSessions();
    surfaceChanged = undefined;
  };
  return Object.assign(dispose, {
    resetScope: () => (ready && !disposed ? lease : null),
    resetStartedAt: () => scopeStartedAt,
    flushForReset: async (expected: NonNullable<typeof lease>) => {
      if (!ready || disposed || lease !== expected) throw new Error("Recovery is not ready");
      if (timer) clearTimeout(timer);
      timer = undefined;
      await saveFrontendRecovery(expected, ++revision, snapshot());
      if (!ready || disposed || lease !== expected) throw new Error("Recovery scope changed");
    },
  });
}
