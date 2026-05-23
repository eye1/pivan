import { useCallback, useState } from "react";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import type { RootState } from "../store/store";
import {
  userLiveSessionChanged,
  piRpcSessionRegistered,
  piRpcSessionUnregistered,
} from "../store/slices/harnessSlice";
import { selectPiStatuses } from "../store/selectors/piRpcSelectors";
import { piRpcStartSession, piRpcCloseSession } from "../services/piRpc";
import {
  sessionConnecting,
  sessionConnected,
  sessionDisconnected,
  sessionRemoved,
} from "../store/slices/piRpcSlice";
import { PiHarnessPanel } from "./PiHarnessPanel";

interface PiTabInfo {
  sessionId: string; // UUID for piRpcSlice / pi RPC stdin routing
  bridgeSessionId: number | null; // numeric cockpit session ID for Pi RPC activity
  label: string;
}

let piTabCounter = 0;

/**
 * Pi session panel.
 *
 * T111 v3 removed embedded CLI terminals; this panel now owns only Pi RPC tabs.
 * The numeric bridgeSessionId remains as the cockpit/session-activity key for
 * this iteration, but there is no PTY/xterm-backed terminal surface anymore.
 */
export function TerminalPanel() {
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

  const openPiTab = useCallback(() => {
    if (!workspaceRoot) return;
    piTabCounter += 1;
    const sid = `pi-session-${crypto.randomUUID()}`;
    const label = `Pi ${piTabCounter}`;

    dispatch(sessionConnecting(sid));
    setPiTabs((prev) => [...prev, { sessionId: sid, bridgeSessionId: null, label }]);
    setActivePiSessionId(sid);

    void piRpcStartSession(sid).then((bridgeSessionId) => {
      dispatch(sessionConnected(sid));
      setPiTabs((prev) => prev.map((t) => (t.sessionId === sid ? { ...t, bridgeSessionId } : t)));
      dispatch(piRpcSessionRegistered({ bridgeSessionId, rpcSessionId: sid }));
      dispatch(userLiveSessionChanged(bridgeSessionId));
      setPiFocusCounter((c) => c + 1);
    });
  }, [dispatch, workspaceRoot]);

  const selectPiTab = useCallback(
    (sessionId: string) => {
      setActivePiSessionId(sessionId);
      const tab = piTabs.find((t) => t.sessionId === sessionId);
      if (tab?.bridgeSessionId != null) {
        dispatch(userLiveSessionChanged(tab.bridgeSessionId));
      }
      setPiFocusCounter((c) => c + 1);
    },
    [dispatch, piTabs],
  );

  const closePiTab = useCallback(
    async (sessionId: string) => {
      const closingBridgeSessionId = piTabs.find((t) => t.sessionId === sessionId)?.bridgeSessionId;
      const remaining = piTabs.filter((t) => t.sessionId !== sessionId);

      setPiTabs(remaining);
      setActivePiSessionId((prev) => {
        if (prev !== sessionId) return prev;
        return remaining.length > 0 ? remaining[remaining.length - 1].sessionId : null;
      });

      await piRpcCloseSession(sessionId);
      if (closingBridgeSessionId !== null && closingBridgeSessionId !== undefined) {
        dispatch(piRpcSessionUnregistered(closingBridgeSessionId));
      }
      dispatch(sessionDisconnected(sessionId));
      dispatch(sessionRemoved(sessionId));
    },
    [dispatch, piTabs],
  );

  const showPlaceholder = piTabs.length === 0;

  return (
    <div className="panel-body terminal-panel-body">
      <div className="terminal-layout">
        <div className="terminal-tab-column">
          {piTabs.length > 0 ? (
            <div className="terminal-tab-list" role="tablist" aria-label="Pi sessions">
              {piTabs.map((tab) => {
                const isActive = activePiSessionId === tab.sessionId;
                const piStatus = piStatuses[tab.sessionId] ?? "disconnected";
                const piStatusClass =
                  piStatus === "running" || piStatus === "connecting"
                    ? "terminal-tab-status-busy"
                    : piStatus === "connected" || piStatus === "idle"
                      ? "terminal-tab-status-idle"
                      : "terminal-tab-status-unknown";
                return (
                  <button
                    key={tab.sessionId}
                    className={`tree-button terminal-tab-button ${piStatusClass}${isActive ? " active" : ""}`}
                    onClick={() => selectPiTab(tab.sessionId)}
                    role="tab"
                    aria-selected={isActive}
                    title={`Pi Harness · ${tab.label}`}
                  >
                    <span className="terminal-tab-main">
                      <span className="terminal-tab-label">
                        <span className="terminal-tab-status-dot" aria-hidden="true" />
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

        <div className="terminal-session-stack">
          {piTabs.map((tab) => (
            <div
              key={tab.sessionId}
              className={
                activePiSessionId === tab.sessionId
                  ? "terminal-session active"
                  : "terminal-session hidden"
              }
            >
              <PiHarnessPanel
                sessionId={tab.sessionId}
                bridgeSessionId={tab.bridgeSessionId}
                focusCounter={activePiSessionId === tab.sessionId ? piFocusCounter : undefined}
                onRename={(name) => renamePiTab(tab.sessionId, name)}
              />
            </div>
          ))}
          {showPlaceholder ? (
            <div className="terminal-placeholder">
              <div className="terminal-line prompt">No Pi session open</div>
              <div className="terminal-line">Click 🤖 to start a Pi Harness session.</div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
