import { useCallback, useEffect, useState } from "react";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import type { RootState } from "../store/store";
import {
  userLiveSessionChanged,
  piRpcSessionRegistered,
  piRpcSessionUnregistered,
  harnessSessionEnded,
} from "../store/slices/harnessSlice";
import { sessionCleared } from "../store/slices/sessionsSlice";
import { diffRecordsClearedForSession } from "../store/slices/diffRecordsSlice";
import { selectPiStatuses } from "../store/selectors/piRpcSelectors";
import { piRpcStartSession, piRpcCloseSession } from "../services/piRpc";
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
  const piStatuses = useAppSelector(selectPiStatuses);

  const [piTabs, setPiTabs] = useState<PiTabInfo[]>([]);
  const [activePiSessionId, setActivePiSessionId] = useState<string | null>(null);
  const [piFocusCounter, setPiFocusCounter] = useState(0);

  const renamePiTab = useCallback((sessionId: string, newName: string) => {
    setPiTabs((prev) =>
      prev.map((t) => (t.sessionId === sessionId ? { ...t, label: newName } : t)),
    );
  }, []);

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

    void piRpcStartSession(sid).then((cockpitSessionId) => {
      dispatch(sessionConnected(sid));
      setPiTabs((prev) => prev.map((t) => (t.sessionId === sid ? { ...t, cockpitSessionId } : t)));
      dispatch(piRpcSessionRegistered({ cockpitSessionId, rpcSessionId: sid }));
      dispatch(userLiveSessionChanged(cockpitSessionId));
      setPiFocusCounter((c) => c + 1);
    });
    return sid;
  }, [dispatch, workspaceRoot]);

  const selectPiTab = useCallback(
    (sessionId: string) => {
      setActivePiSessionId(sessionId);
      const tab = piTabs.find((t) => t.sessionId === sessionId);
      if (tab?.cockpitSessionId != null) {
        dispatch(userLiveSessionChanged(tab.cockpitSessionId));
      }
      setPiFocusCounter((c) => c + 1);
    },
    [dispatch, piTabs],
  );

  const closePiTab = useCallback(
    async (sessionId: string) => {
      const closingCockpitSessionId = piTabs.find(
        (t) => t.sessionId === sessionId,
      )?.cockpitSessionId;
      const remaining = piTabs.filter((t) => t.sessionId !== sessionId);

      setPiTabs(remaining);
      setActivePiSessionId((prev) => {
        if (prev !== sessionId) return prev;
        return remaining.length > 0 ? remaining[remaining.length - 1].sessionId : null;
      });

      await piRpcCloseSession(sessionId);
      if (closingCockpitSessionId !== null && closingCockpitSessionId !== undefined) {
        dispatch(harnessSessionEnded({ sessionId: closingCockpitSessionId }));
        dispatch(sessionCleared(closingCockpitSessionId));
        dispatch(diffRecordsClearedForSession(closingCockpitSessionId));
        dispatch(piRpcSessionUnregistered(closingCockpitSessionId));
      }
      dispatch(sessionDisconnected(sessionId));
      dispatch(sessionRemoved(sessionId));
    },
    [dispatch, piTabs],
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
        const targetSessionId = command.sessionId ?? activePiSessionId;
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
  }, [activePiSessionId, openPiTab]);

  const showPlaceholder = piTabs.length === 0;

  return (
    <div className="panel-body pi-session-panel-body">
      <div className="pi-session-layout">
        <div className="pi-session-tab-column">
          {piTabs.length > 0 ? (
            <div className="pi-session-tab-list" role="tablist" aria-label="Pi sessions">
              {piTabs.map((tab) => {
                const isActive = activePiSessionId === tab.sessionId;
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
                      className="close-x"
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
          {piTabs.map((tab) => (
            <div
              key={tab.sessionId}
              className={
                activePiSessionId === tab.sessionId ? "pi-session active" : "pi-session hidden"
              }
            >
              <PiHarnessPanel
                sessionId={tab.sessionId}
                cockpitSessionId={tab.cockpitSessionId}
                focusCounter={activePiSessionId === tab.sessionId ? piFocusCounter : undefined}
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
