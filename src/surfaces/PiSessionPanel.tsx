import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import type { RootState } from "../store/store";
import {
  userLiveSessionChanged,
  piRpcSessionRegistered,
  piRpcSessionLabelChanged,
  piRpcSessionUnregistered,
  harnessSessionEnded,
} from "../store/slices/harnessSlice";
import { sessionRemoved as cockpitSessionRemoved } from "../store/slices/sessionsSlice";
import { diffRecordsClearedForSession } from "../store/slices/diffRecordsSlice";
import { selectPiStatuses } from "../store/selectors/piRpcSelectors";
import { selectCockpitVisible } from "../store/selectors/uiPrefsSelectors";
import {
  cockpitRailPanelSet,
  userCockpitShown,
  workspaceErrorSet,
} from "../store/slices/uiPrefsSlice";
import { userTabActivated } from "../store/slices/tabsSlice";
import {
  piRpcStartSession,
  piRpcCloseSession,
  piRpcSendRaw,
  piRpcSendInput,
  piRpcSendRawAndWaitForResponsePayload,
} from "../services/piRpc";
import { applyDefaultPiModelPreference } from "../lib/defaultPiModel";
import { applyDefaultPiThinkingLevelPreference } from "../lib/defaultPiThinking";
import {
  initialPromptSent,
  sessionConnecting,
  sessionConnected,
  sessionDisconnected,
  sessionRemoved,
  turnRunning,
  sessionError,
} from "../store/slices/piRpcSlice";
import { onDevBridgeCommand, reportDevBridgeResult } from "../services/devBridgeEvents";
import { routePiCommand } from "../lib/pi";
import type { PiSessionOverrides } from "../lib/piSessionOverrides";
import { formatError } from "../lib/format";
import { LIVE_COCKPIT_TAB_ID } from "../types";
import { EmptyState } from "../sharedComponents";
import {
  PiSessionShellContext,
  usePiSessionShell,
  type PiSessionShellContextValue,
  type PiSessionTabView,
} from "../hooks/usePiSessionShell";
import { PiHarnessPanel } from "./PiHarnessPanel";

interface PiTabInfo {
  sessionId: string; // UUID for piRpcSlice / pi RPC stdin routing
  cockpitSessionId: number | null; // numeric cockpit session ID for Pi RPC activity
  label: string;
}

let piTabCounter = 0;

function labelForRegisteredPiSession(
  sessionId: string,
  cockpitSessionId: number,
  registeredLabel?: string | null,
): string {
  const label = registeredLabel?.trim();
  if (label) return label;
  if (sessionId.startsWith("kanban-task-")) return "Kanban task";
  return `Pi ${cockpitSessionId}`;
}

function shouldAutoFocusRegisteredPiSession(
  sessionId: string,
  context?: { taskPath?: string | null } | null,
): boolean {
  if (sessionId.startsWith("guided-create-task-")) return true;
  return (
    sessionId.startsWith("kanban-task-") &&
    !sessionId.includes("-resume-") &&
    Boolean(context?.taskPath)
  );
}

function statusClass(status: string) {
  if (status === "running" || status === "connecting") return "pi-session-tab-status-busy";
  if (status === "connected" || status === "idle") return "pi-session-tab-status-idle";
  return "pi-session-tab-status-unknown";
}

function piRpcResponseErrorMessage(data: unknown): string | null {
  if (!data || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  const candidate = record.error ?? record.errorMessage ?? record.message;
  return typeof candidate === "string" && candidate.trim() ? candidate.trim() : null;
}

function PiSessionHarnessStack({
  tabs,
  effectiveActivePiSessionId,
  focusCounter,
  renamePiSession,
  commandRenamePiSession,
  inputDraftsBySessionId,
  setInputDraftForSession,
}: {
  tabs: PiSessionTabView[];
  effectiveActivePiSessionId: string | null;
  focusCounter: number;
  renamePiSession: (sessionId: string, name: string) => void;
  commandRenamePiSession: (sessionId: string, name: string) => Promise<void>;
  inputDraftsBySessionId: Record<string, string>;
  setInputDraftForSession: (sessionId: string, value: string) => void;
}) {
  const showPlaceholder = tabs.length === 0;

  return (
    <div className="pi-session-stack pi-session-stack--cockpit">
      {tabs.map((tab) => {
        const isActive = effectiveActivePiSessionId === tab.sessionId;
        return (
          <div key={tab.sessionId} className={isActive ? "pi-session active" : "pi-session hidden"}>
            <PiHarnessPanel
              sessionId={tab.sessionId}
              cockpitSessionId={tab.cockpitSessionId}
              focusCounter={isActive ? focusCounter : undefined}
              onRename={(name) => renamePiSession(tab.sessionId, name)}
              onCommandRename={(name) => commandRenamePiSession(tab.sessionId, name)}
              draftText={inputDraftsBySessionId[tab.sessionId] ?? ""}
              onDraftTextChange={(value) => setInputDraftForSession(tab.sessionId, value)}
              isActive={isActive}
            />
          </div>
        );
      })}
      {showPlaceholder ? (
        <div className="pi-session-placeholder pi-session-placeholder--cockpit">
          <div className="pi-session-line prompt">No Pi session open</div>
          <div className="pi-session-line">
            Use the Editor toolbar 🤖 action or ⌘⇧N to start a Pi Harness session.
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function PiSessionShellProvider({ children }: { children: ReactNode }) {
  const dispatch = useAppDispatch();
  const workspaceRoot = useAppSelector((s: RootState) => s.workspace.summary?.root ?? null);
  const defaultPiModel = useAppSelector((s: RootState) => s.uiPrefs.defaultPiModel ?? null);
  const defaultPiThinkingLevel = useAppSelector(
    (s: RootState) => s.uiPrefs.defaultPiThinkingLevel ?? null,
  );
  const piHypaRuntimeCompressionEnabled = useAppSelector(
    (s: RootState) => s.uiPrefs.piHypaRuntimeCompressionEnabled,
  );
  const piStatuses = useAppSelector(selectPiStatuses);
  const registeredCockpitSessionIds = useAppSelector((s: RootState) => s.harness.piRpcSessionIds);
  const rpcSessionIdByCockpitId = useAppSelector(
    (s: RootState) => s.harness.piRpcSessionIdByCockpitId,
  );
  const piSessionLabelByCockpitId = useAppSelector(
    (s: RootState) => s.harness.piRpcSessionLabelByCockpitId ?? {},
  );
  const piSessionContextByCockpitId = useAppSelector(
    (s: RootState) => s.harness.piRpcSessionContextByCockpitId ?? {},
  );
  const liveCockpitSessionId = useAppSelector((s: RootState) => s.harness.liveCockpitSessionId);
  const cockpitVisible = useAppSelector(selectCockpitVisible);
  const registeredPiTabs = useMemo(
    () =>
      registeredCockpitSessionIds.flatMap((cockpitSessionId) => {
        const sessionId = rpcSessionIdByCockpitId[cockpitSessionId];
        return sessionId
          ? [
              {
                cockpitSessionId,
                sessionId,
                label: piSessionLabelByCockpitId[cockpitSessionId],
                context: piSessionContextByCockpitId[cockpitSessionId] ?? null,
              },
            ]
          : [];
      }),
    [
      registeredCockpitSessionIds,
      rpcSessionIdByCockpitId,
      piSessionLabelByCockpitId,
      piSessionContextByCockpitId,
    ],
  );

  const [piTabs, setPiTabs] = useState<PiTabInfo[]>([]);
  const [activePiSessionId, setActivePiSessionId] = useState<string | null>(null);
  const [inputDraftsBySessionId, setInputDraftsBySessionId] = useState<Record<string, string>>({});
  const [piFocusCounter, setPiFocusCounter] = useState(0);
  const [harnessHost, setHarnessHost] = useState<HTMLDivElement | null>(null);
  const [fallbackHarnessHost, setFallbackHarnessHost] = useState<HTMLDivElement | null>(null);
  const autoFocusedRegisteredSessionRef = useRef<string | null>(null);

  const displayedPiTabs = useMemo<PiTabInfo[]>(() => {
    const next: PiTabInfo[] = registeredPiTabs.map((registered) => ({
      sessionId: registered.sessionId,
      cockpitSessionId: registered.cockpitSessionId,
      label: labelForRegisteredPiSession(
        registered.sessionId,
        registered.cockpitSessionId,
        registered.label,
      ),
    }));
    for (const localTab of piTabs) {
      const existingIndex = next.findIndex((tab) => tab.sessionId === localTab.sessionId);
      if (existingIndex >= 0) {
        next[existingIndex] = {
          ...localTab,
          cockpitSessionId: next[existingIndex].cockpitSessionId,
        };
        continue;
      }
      next.push(localTab);
    }
    return next;
  }, [piTabs, registeredPiTabs]);
  const liveRegisteredPiTab =
    registeredPiTabs.find((tab) => tab.cockpitSessionId === liveCockpitSessionId) ?? null;
  const liveRegisteredSessionId = liveRegisteredPiTab?.sessionId ?? null;
  const effectiveActivePiSessionId = activePiSessionId ?? liveRegisteredSessionId;
  const tabs = useMemo<PiSessionTabView[]>(
    () =>
      displayedPiTabs.map((tab) => ({
        ...tab,
        status: piStatuses[tab.sessionId] ?? "disconnected",
        isActive: effectiveActivePiSessionId === tab.sessionId,
      })),
    [displayedPiTabs, effectiveActivePiSessionId, piStatuses],
  );
  const activeTab = tabs.find((tab) => tab.sessionId === effectiveActivePiSessionId) ?? null;

  const setInputDraftForSession = useCallback((sessionId: string, value: string) => {
    setInputDraftsBySessionId((prev) => {
      if (value === "") {
        if (!(sessionId in prev)) return prev;
        const next = { ...prev };
        delete next[sessionId];
        return next;
      }
      if (prev[sessionId] === value) return prev;
      return { ...prev, [sessionId]: value };
    });
  }, []);

  useEffect(() => {
    if (!liveRegisteredPiTab) return;
    if (
      !shouldAutoFocusRegisteredPiSession(
        liveRegisteredPiTab.sessionId,
        liveRegisteredPiTab.context,
      )
    ) {
      return;
    }
    if (autoFocusedRegisteredSessionRef.current === liveRegisteredPiTab.sessionId) return;

    autoFocusedRegisteredSessionRef.current = liveRegisteredPiTab.sessionId;
    setActivePiSessionId(liveRegisteredPiTab.sessionId);
    setPiFocusCounter((c) => c + 1);
  }, [liveRegisteredPiTab]);

  const showSessionCockpit = useCallback(() => {
    dispatch(cockpitRailPanelSet("session"));
    dispatch(userCockpitShown());
    dispatch(userTabActivated(LIVE_COCKPIT_TAB_ID));
  }, [dispatch]);

  const renamePiSession = useCallback(
    (sessionId: string, newName: string) => {
      const registered = registeredPiTabs.find((tab) => tab.sessionId === sessionId);
      if (registered?.cockpitSessionId !== undefined) {
        dispatch(
          piRpcSessionLabelChanged({
            cockpitSessionId: registered.cockpitSessionId,
            label: newName,
          }),
        );
      }
      setPiTabs((prev) => {
        const existing = prev.find((tab) => tab.sessionId === sessionId);
        if (existing) {
          return prev.map((tab) =>
            tab.sessionId === sessionId ? { ...tab, label: newName } : tab,
          );
        }
        return [
          ...prev,
          {
            sessionId,
            cockpitSessionId: registered?.cockpitSessionId ?? null,
            label: newName,
          },
        ];
      });
    },
    [dispatch, registeredPiTabs],
  );

  const commandRenamePiSession = useCallback(
    async (sessionId: string, newName: string) => {
      const trimmedName = newName.trim();
      if (!trimmedName) return;
      const response = await piRpcSendRawAndWaitForResponsePayload(
        sessionId,
        JSON.stringify({ type: "set_session_name", name: trimmedName }),
        ["set_session_name"],
      );
      if (response.success === false) {
        throw new Error(
          piRpcResponseErrorMessage(response.data) ?? "Pi RPC rejected set_session_name",
        );
      }
      renamePiSession(sessionId, trimmedName);
    },
    [renamePiSession],
  );

  const promptRenamePiSession = useCallback(
    (sessionId: string, currentName: string) => {
      const requestedName = window.prompt("Rename Pi tab", currentName)?.trim();
      if (!requestedName) return;
      const action = routePiCommand(`/name ${requestedName}`);
      if (action?.type !== "rename") return;
      void commandRenamePiSession(sessionId, action.name).catch((error: unknown) => {
        dispatch(
          sessionError({
            sessionId,
            message: formatError(error, "rename Pi session"),
            quiet: false,
          }),
        );
      });
    },
    [commandRenamePiSession, dispatch],
  );

  const openPiSession = useCallback(
    (options?: {
      showCockpit?: boolean;
      overrides?: PiSessionOverrides;
      label?: string;
      sessionName?: string;
      initialPrompt?: string;
      openResumePicker?: boolean;
    }) => {
      if (!workspaceRoot) return null;
      if (options?.showCockpit) showSessionCockpit();
      piTabCounter += 1;
      const sid = `pi-session-${crypto.randomUUID()}`;
      const label = options?.label?.trim() || `Pi ${piTabCounter}`;
      const sessionName = options?.sessionName?.trim();
      const initialPrompt = options?.initialPrompt?.trim();
      const openResumePicker = Boolean(options?.openResumePicker);
      const overrides = options?.overrides;

      dispatch(sessionConnecting(sid));
      setPiTabs((prev) => [...prev, { sessionId: sid, cockpitSessionId: null, label }]);
      setActivePiSessionId(sid);

      void piRpcStartSession(sid, undefined, { piHypaRuntimeCompressionEnabled }).then(
        async (cockpitSessionId) => {
          const overrideWarnings: string[] = [];

          if (sessionName) {
            try {
              await piRpcSendRaw(
                sid,
                JSON.stringify({ type: "set_session_name", name: sessionName }),
              );
            } catch (error) {
              overrideWarnings.push(
                `Session name could not be applied (${formatError(error, "set session name")}).`,
              );
            }
          }

          // Apply explicit per-session overrides before defaults, matching
          // Kanban Start and guided Create task precedence. When no explicit
          // override is selected, fall back to the saved App Settings
          // default model/thinking level. Any apply/default failure is
          // non-fatal: collect a warning and proceed with Pi defaults.
          if (overrides?.model) {
            try {
              await piRpcSendRaw(
                sid,
                JSON.stringify({
                  type: "set_model",
                  provider: overrides.model.provider,
                  modelId: overrides.model.id,
                }),
              );
            } catch (error) {
              overrideWarnings.push(
                `Model override could not be applied (${formatError(error, "apply model override")}).`,
              );
            }
          } else {
            const defaultModelResult = await applyDefaultPiModelPreference({
              sessionId: sid,
              defaultModel: defaultPiModel,
            });
            if (defaultModelResult.warning) overrideWarnings.push(defaultModelResult.warning);
          }

          if (overrides?.thinkingLevel) {
            try {
              await piRpcSendRaw(
                sid,
                JSON.stringify({ type: "set_thinking_level", level: overrides.thinkingLevel }),
              );
            } catch (error) {
              overrideWarnings.push(
                `Thinking override could not be applied (${formatError(error, "apply thinking override")}).`,
              );
            }
          } else {
            const defaultThinkingResult = await applyDefaultPiThinkingLevelPreference({
              sessionId: sid,
              defaultLevel: defaultPiThinkingLevel,
            });
            if (defaultThinkingResult.warning) overrideWarnings.push(defaultThinkingResult.warning);
          }

          if (initialPrompt) {
            dispatch(
              initialPromptSent({
                sessionId: sid,
                text: initialPrompt,
                source: "manual",
                cockpitSessionId,
              }),
            );
          }
          dispatch(sessionConnected(sid));
          setPiTabs((prev) =>
            prev.map((t) => (t.sessionId === sid ? { ...t, cockpitSessionId } : t)),
          );
          dispatch(piRpcSessionRegistered({ cockpitSessionId, rpcSessionId: sid, label }));
          dispatch(userLiveSessionChanged(cockpitSessionId));
          dispatch(
            workspaceErrorSet(overrideWarnings.length > 0 ? overrideWarnings.join(" ") : null),
          );
          setPiFocusCounter((c) => c + 1);
          if (openResumePicker) {
            try {
              await piRpcSendRaw(sid, JSON.stringify({ type: "list_sessions" }));
            } catch (error) {
              dispatch(
                sessionError({
                  sessionId: sid,
                  message: formatError(error, "open resume picker"),
                  quiet: false,
                }),
              );
            }
          }
          if (initialPrompt) {
            dispatch(turnRunning(sid));
            await piRpcSendInput(sid, initialPrompt);
          }
        },
      );
      return sid;
    },
    [
      defaultPiModel,
      defaultPiThinkingLevel,
      dispatch,
      piHypaRuntimeCompressionEnabled,
      showSessionCockpit,
      workspaceRoot,
    ],
  );

  const selectPiSession = useCallback(
    (sessionId: string) => {
      setActivePiSessionId(sessionId);
      const tab = displayedPiTabs.find((t) => t.sessionId === sessionId);
      if (tab?.cockpitSessionId != null) {
        dispatch(userLiveSessionChanged(tab.cockpitSessionId));
      }
      // T397 — selecting an individual Sidebar Pi session row always reveals
      // the singleton Cockpit and activates the live cockpit tab, but only
      // lands on the Session rail when Cockpit was not already visible. When
      // Cockpit is already open, the operator's active rail panel (Trace,
      // Plan, Diff, etc.) is preserved across session switches. Explicit
      // launch flows (openPiSession/dev-bridge) still force Session via
      // showSessionCockpit().
      if (!cockpitVisible) {
        dispatch(cockpitRailPanelSet("session"));
      }
      dispatch(userCockpitShown());
      dispatch(userTabActivated(LIVE_COCKPIT_TAB_ID));
      setPiFocusCounter((c) => c + 1);
    },
    [cockpitVisible, dispatch, displayedPiTabs],
  );

  const closePiSession = useCallback(
    async (sessionId: string) => {
      const closingTab = displayedPiTabs.find((t) => t.sessionId === sessionId);
      const closingCockpitSessionId = closingTab?.cockpitSessionId;
      const remainingLocal = piTabs.filter((t) => t.sessionId !== sessionId);
      const remainingDisplayed = displayedPiTabs.filter((t) => t.sessionId !== sessionId);
      const wasActive = effectiveActivePiSessionId === sessionId;
      const nextActiveTab = wasActive
        ? (remainingDisplayed[remainingDisplayed.length - 1] ?? null)
        : null;

      setPiTabs(remainingLocal);
      setInputDraftForSession(sessionId, "");
      setActivePiSessionId((prev) => {
        const currentActiveSessionId = prev ?? effectiveActivePiSessionId;
        if (currentActiveSessionId !== sessionId) return prev;
        return nextActiveTab?.sessionId ?? null;
      });

      if (closingCockpitSessionId !== null && closingCockpitSessionId !== undefined) {
        dispatch(harnessSessionEnded({ sessionId: closingCockpitSessionId }));
        dispatch(cockpitSessionRemoved(closingCockpitSessionId));
        dispatch(diffRecordsClearedForSession(closingCockpitSessionId));
        dispatch(piRpcSessionUnregistered(closingCockpitSessionId));
        if (wasActive) {
          dispatch(userLiveSessionChanged(nextActiveTab?.cockpitSessionId ?? null));
        }
      }
      dispatch(sessionDisconnected(sessionId));
      dispatch(sessionRemoved(sessionId));

      await piRpcCloseSession(sessionId);
    },
    [dispatch, displayedPiTabs, effectiveActivePiSessionId, piTabs, setInputDraftForSession],
  );

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | null = null;

    void onDevBridgeCommand((command) => {
      if (cancelled) return;
      if (command.type === "open-pi-session") {
        const sessionId = openPiSession({ showCockpit: true });
        void reportDevBridgeResult(command.requestId, { ok: true, sessionId });
        return;
      }
      if (command.type === "send-pi-input") {
        const targetSessionId = command.sessionId ?? effectiveActivePiSessionId;
        if (!targetSessionId || !command.text?.trim()) {
          const error = "send-pi-input requires an active Pi session and text";
          console.warn(`[dev-bridge] ${error}`);
          void reportDevBridgeResult(command.requestId, { ok: false, error });
          return;
        }
        window.dispatchEvent(
          new CustomEvent("repohub-dev-bridge-send-pi-input", {
            detail: { sessionId: targetSessionId, text: command.text },
          }),
        );
        void reportDevBridgeResult(command.requestId, {
          ok: true,
          sessionId: targetSessionId,
          textLength: command.text.length,
        });
      }
    }).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [effectiveActivePiSessionId, openPiSession]);

  const registerHarnessHost = useCallback((node: HTMLDivElement | null) => {
    setHarnessHost(node);
  }, []);

  const contextValue = useMemo<PiSessionShellContextValue>(
    () => ({
      tabs,
      activePiSessionId,
      effectiveActivePiSessionId,
      activeTab,
      focusCounter: piFocusCounter,
      canOpenPiSession: Boolean(workspaceRoot),
      openPiSession,
      selectPiSession,
      renamePiSession,
      promptRenamePiSession,
      closePiSession,
      registerHarnessHost,
    }),
    [
      tabs,
      activePiSessionId,
      effectiveActivePiSessionId,
      activeTab,
      piFocusCounter,
      workspaceRoot,
      openPiSession,
      selectPiSession,
      renamePiSession,
      promptRenamePiSession,
      closePiSession,
      registerHarnessHost,
    ],
  );

  const portalHost = harnessHost ?? fallbackHarnessHost;

  return (
    <PiSessionShellContext.Provider value={contextValue}>
      {children}
      <div
        ref={setFallbackHarnessHost}
        className="pi-session-hidden-runtime-host"
        aria-hidden="true"
      />
      {portalHost
        ? createPortal(
            <PiSessionHarnessStack
              tabs={tabs}
              effectiveActivePiSessionId={effectiveActivePiSessionId}
              focusCounter={piFocusCounter}
              renamePiSession={renamePiSession}
              commandRenamePiSession={commandRenamePiSession}
              inputDraftsBySessionId={inputDraftsBySessionId}
              setInputDraftForSession={setInputDraftForSession}
            />,
            portalHost,
          )
        : null}
    </PiSessionShellContext.Provider>
  );
}

export function PiSessionsSidebarPane() {
  const { tabs, canOpenPiSession, selectPiSession, promptRenamePiSession, closePiSession } =
    usePiSessionShell();

  return (
    <section className="task-surface pi-sessions-sidebar-surface" aria-label="Pi Sessions">
      <div className="section-title-row">
        <div className="section-title no-margin">Pi Sessions</div>
        <div className="task-filter-row">
          <span className="muted-note pi-sessions-shortcut-hint">⌘4</span>
        </div>
      </div>
      {tabs.length === 0 ? (
        <EmptyState
          title="No Pi sessions"
          body={
            canOpenPiSession
              ? "Use the Editor toolbar 🤖 action or ⌘⇧N to start a Pi Harness session."
              : "Open a workspace before starting a Pi Harness session."
          }
        />
      ) : (
        <div
          className="pi-session-tab-list pi-session-sidebar-list"
          role="tablist"
          aria-label="Pi sessions"
        >
          {tabs.map((tab) => (
            <button
              key={tab.sessionId}
              type="button"
              className={`tree-button pi-session-tab-button ${statusClass(tab.status)}${tab.isActive ? " active" : ""}`}
              onClick={() => selectPiSession(tab.sessionId)}
              onKeyDown={(event) => {
                if (event.key !== "F2") return;
                event.preventDefault();
                event.stopPropagation();
                promptRenamePiSession(tab.sessionId, tab.label);
              }}
              role="tab"
              aria-selected={tab.isActive}
              title={`Pi Harness · ${tab.label}`}
            >
              <span className="pi-session-tab-main">
                <span
                  className="pi-session-tab-label"
                  title="Double-click or press F2 to rename this Pi session"
                  onDoubleClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    promptRenamePiSession(tab.sessionId, tab.label);
                  }}
                >
                  <span className="pi-session-tab-status-dot" aria-hidden="true" />
                  <span>{tab.label}</span>
                </span>
                <span className="pi-session-tab-subtitle">{tab.status}</span>
              </span>
              <span
                className="pi-session-close-button"
                role="button"
                aria-label={`Close ${tab.label}`}
                title={`Close ${tab.label}`}
                onClick={(event) => {
                  event.stopPropagation();
                  void closePiSession(tab.sessionId);
                }}
              >
                ×
              </span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

export function PiSessionHarnessDock() {
  const { registerHarnessHost } = usePiSessionShell();
  return <div className="pi-session-cockpit-dock" ref={registerHarnessHost} />;
}
