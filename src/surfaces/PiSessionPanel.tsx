import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import type { RootState } from "../store/store";
import {
  userLiveSessionChanged,
  piRpcSessionRegistered,
  piRpcSessionUnregistered,
  harnessSessionEnded,
} from "../store/slices/harnessSlice";
import { sessionRemoved as cockpitSessionRemoved } from "../store/slices/sessionsSlice";
import { diffRecordsClearedForSession } from "../store/slices/diffRecordsSlice";
import { selectPiStatuses } from "../store/selectors/piRpcSelectors";
import { workspaceErrorSet } from "../store/slices/uiPrefsSlice";
import { piRpcStartSession, piRpcCloseSession } from "../services/piRpc";
import { applyDefaultPiModelPreference } from "../lib/defaultPiModel";
import { applyDefaultPiThinkingLevelPreference } from "../lib/defaultPiThinking";
import {
  sessionConnecting,
  sessionConnected,
  sessionDisconnected,
  sessionRemoved,
} from "../store/slices/piRpcSlice";
import { onDevBridgeCommand, reportDevBridgeResult } from "../services/devBridgeEvents";
import { routePiCommand } from "../lib/pi";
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

/**
 * Pi session panel.
 *
 * T111 v3 removed embedded CLI terminals; this panel now owns only Pi RPC tabs.
 * The numeric cockpitSessionId remains as the cockpit/session-activity key for
 * this iteration, but there is no PTY/xterm-backed terminal surface anymore.
 */
export function PiSessionPanel() {
  const dispatch = useAppDispatch();
  const workspaceRoot = useAppSelector((s: RootState) => s.workspace.summary?.root ?? null);
  const defaultPiModel = useAppSelector((s: RootState) => s.uiPrefs.defaultPiModel ?? null);
  const defaultPiThinkingLevel = useAppSelector(
    (s: RootState) => s.uiPrefs.defaultPiThinkingLevel ?? null,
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
  const [piFocusCounter, setPiFocusCounter] = useState(0);
  const autoFocusedRegisteredSessionRef = useRef<string | null>(null);
  const displayedPiTabs = useMemo(() => {
    const next = [...piTabs];
    for (const registered of registeredPiTabs) {
      const existingIndex = next.findIndex((tab) => tab.sessionId === registered.sessionId);
      if (existingIndex >= 0) {
        next[existingIndex] = {
          ...next[existingIndex],
          cockpitSessionId: registered.cockpitSessionId,
        };
        continue;
      }
      next.push({
        sessionId: registered.sessionId,
        cockpitSessionId: registered.cockpitSessionId,
        label: labelForRegisteredPiSession(
          registered.sessionId,
          registered.cockpitSessionId,
          registered.label,
        ),
      });
    }
    return next;
  }, [piTabs, registeredPiTabs]);
  const liveRegisteredPiTab =
    registeredPiTabs.find((tab) => tab.cockpitSessionId === liveCockpitSessionId) ?? null;
  const liveRegisteredSessionId = liveRegisteredPiTab?.sessionId ?? null;
  const effectiveActivePiSessionId = activePiSessionId ?? liveRegisteredSessionId;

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

  const renamePiTab = useCallback(
    (sessionId: string, newName: string) => {
      setPiTabs((prev) => {
        const existing = prev.find((tab) => tab.sessionId === sessionId);
        if (existing) {
          return prev.map((tab) =>
            tab.sessionId === sessionId ? { ...tab, label: newName } : tab,
          );
        }
        const registered = registeredPiTabs.find((tab) => tab.sessionId === sessionId);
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
    [registeredPiTabs],
  );

  const promptRenamePiTab = useCallback(
    (sessionId: string, currentName: string) => {
      const requestedName = window.prompt("Rename Pi tab", currentName)?.trim();
      if (!requestedName) return;
      const action = routePiCommand(`/name ${requestedName}`, (name) =>
        renamePiTab(sessionId, name),
      );
      if (action?.type === "rename") renamePiTab(sessionId, action.name);
    },
    [renamePiTab],
  );

  const openPiTab = useCallback(() => {
    if (!workspaceRoot) return null;
    piTabCounter += 1;
    const sid = `pi-session-${crypto.randomUUID()}`;
    const label = `Pi ${piTabCounter}`;

    dispatch(sessionConnecting(sid));
    setPiTabs((prev) => [...prev, { sessionId: sid, cockpitSessionId: null, label }]);
    setActivePiSessionId(sid);

    void piRpcStartSession(sid).then(async (cockpitSessionId) => {
      const defaultModelResult = await applyDefaultPiModelPreference({
        sessionId: sid,
        defaultModel: defaultPiModel,
      });
      const defaultThinkingResult = await applyDefaultPiThinkingLevelPreference({
        sessionId: sid,
        defaultLevel: defaultPiThinkingLevel,
      });
      dispatch(sessionConnected(sid));
      setPiTabs((prev) => prev.map((t) => (t.sessionId === sid ? { ...t, cockpitSessionId } : t)));
      dispatch(piRpcSessionRegistered({ cockpitSessionId, rpcSessionId: sid }));
      dispatch(userLiveSessionChanged(cockpitSessionId));
      dispatch(workspaceErrorSet(defaultThinkingResult.warning ?? defaultModelResult.warning));
      setPiFocusCounter((c) => c + 1);
    });
    return sid;
  }, [defaultPiModel, defaultPiThinkingLevel, dispatch, workspaceRoot]);

  const selectPiTab = useCallback(
    (sessionId: string) => {
      setActivePiSessionId(sessionId);
      const tab = displayedPiTabs.find((t) => t.sessionId === sessionId);
      if (tab?.cockpitSessionId != null) {
        dispatch(userLiveSessionChanged(tab.cockpitSessionId));
      }
      setPiFocusCounter((c) => c + 1);
    },
    [dispatch, displayedPiTabs],
  );

  const closePiTab = useCallback(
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
    [dispatch, displayedPiTabs, effectiveActivePiSessionId, piTabs],
  );

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | null = null;

    void onDevBridgeCommand((command) => {
      if (cancelled) return;
      if (command.type === "open-pi-session") {
        const sessionId = openPiTab();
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
  }, [effectiveActivePiSessionId, openPiTab]);

  const showPlaceholder = displayedPiTabs.length === 0;

  return (
    <div className="panel-body pi-session-panel-body">
      <div className="pi-session-layout">
        <div className="pi-session-tab-column">
          {displayedPiTabs.length > 0 ? (
            <div className="pi-session-tab-list" role="tablist" aria-label="Pi sessions">
              {displayedPiTabs.map((tab) => {
                const isActive = effectiveActivePiSessionId === tab.sessionId;
                const piStatus = piStatuses[tab.sessionId] ?? "disconnected";
                const piStatusClass =
                  piStatus === "running" || piStatus === "connecting"
                    ? "pi-session-tab-status-busy"
                    : piStatus === "connected" || piStatus === "idle"
                      ? "pi-session-tab-status-idle"
                      : "pi-session-tab-status-unknown";
                return (
                  <button
                    key={tab.sessionId}
                    className={`tree-button pi-session-tab-button ${piStatusClass}${isActive ? " active" : ""}`}
                    onClick={() => selectPiTab(tab.sessionId)}
                    onKeyDown={(event) => {
                      if (event.key !== "F2") return;
                      event.preventDefault();
                      event.stopPropagation();
                      promptRenamePiTab(tab.sessionId, tab.label);
                    }}
                    role="tab"
                    aria-selected={isActive}
                    title={`Pi Harness · ${tab.label}`}
                  >
                    <span className="pi-session-tab-main">
                      <span
                        className="pi-session-tab-label"
                        title="Double-click or press F2 to rename this Pi tab"
                        onDoubleClick={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          promptRenamePiTab(tab.sessionId, tab.label);
                        }}
                      >
                        <span className="pi-session-tab-status-dot" aria-hidden="true" />
                        <span>{tab.label}</span>
                      </span>
                    </span>
                    <span
                      className="pi-session-close-button"
                      onClick={(event) => {
                        event.stopPropagation();
                        void closePiTab(tab.sessionId);
                      }}
                    >
                      ×
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}
          <button
            className="pi-open-button"
            onClick={openPiTab}
            disabled={!workspaceRoot}
            title="New Pi Harness Session"
          >
            🤖
          </button>
        </div>

        <div className="pi-session-stack">
          {displayedPiTabs.map((tab) => (
            <div
              key={tab.sessionId}
              className={
                effectiveActivePiSessionId === tab.sessionId
                  ? "pi-session active"
                  : "pi-session hidden"
              }
            >
              <PiHarnessPanel
                sessionId={tab.sessionId}
                cockpitSessionId={tab.cockpitSessionId}
                focusCounter={
                  effectiveActivePiSessionId === tab.sessionId ? piFocusCounter : undefined
                }
                onRename={(name) => renamePiTab(tab.sessionId, name)}
              />
            </div>
          ))}
          {showPlaceholder ? (
            <div className="pi-session-placeholder">
              <div className="pi-session-line prompt">No Pi session open</div>
              <div className="pi-session-line">Click 🤖 to start a Pi Harness session.</div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
