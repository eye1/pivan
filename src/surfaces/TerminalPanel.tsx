import { useEffect, useRef, useCallback, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import type { RootState } from "../store/store";
import {
  selectTerminalSessions,
  selectActiveTerminalSessionId,
  selectLiveTerminalSessionId,
  selectSessionStatuses,
} from "../store/selectors/harnessSelectors";

import {
  terminalSessionCreated,
  terminalSessionClosed,
  activeSessionChanged,
  userLiveSessionChanged,
} from "../store/slices/harnessSlice";
import { sessionEnded as sessionsSessionEnded } from "../store/slices/sessionsSlice";
import type { TerminalOutputEvent, TerminalExitEvent } from "../types";
import { formatTerminalSessionLabel } from "../parsers";
import { closeTerminalSession, createTerminalSession, terminalWrite } from "../services/terminal";
import { registerTerminalInjector } from "../lib/dictationService";
import { useXtermTerminal } from "../hooks/useXtermTerminal";

import {
  piRpcStartSession,
  piRpcCloseSession,
} from "../services/piRpc";
import {
  sessionConnecting,
  sessionConnected,
  sessionDisconnected,
  sessionRemoved,
} from "../store/slices/piRpcSlice";
import { PiHarnessPanel } from "./PiHarnessPanel";

// ── Types ──

interface PiTabInfo {
  sessionId: string;
  label: string;
}

let piTabCounter = 0;

// ── Component ──

export function TerminalPanel() {
  const dispatch = useAppDispatch();

  const sessions = useAppSelector(selectTerminalSessions);
  const activeSessionId = useAppSelector(selectActiveTerminalSessionId);
  const liveSessionId = useAppSelector(selectLiveTerminalSessionId);
  const sessionStatuses = useAppSelector(selectSessionStatuses);
  const workspaceRoot = useAppSelector((s: RootState) => s.workspace.summary?.root ?? null);
  const terminalHeight = useAppSelector((s: RootState) => s.uiPrefs.terminalHeight);

  const containerRefs = useRef<Record<number, HTMLDivElement | null>>({});

  const {
    openTerminal,
    closeTerminal: closeXterm,
    writeOutput,
    refitTerminal,
    focusTerminal,
    disposeAll,
  } = useXtermTerminal();

  // ── Pi tab state ──
  const [piTabs, setPiTabs] = useState<PiTabInfo[]>([]);
  const [activePiSessionId, setActivePiSessionId] = useState<string | null>(null);

  const activeSessionIdRef = useRef<number | null>(activeSessionId);
  useEffect(() => {
    activeSessionIdRef.current = activeSessionId;
  }, [activeSessionId]);

  // Tauri event listeners (output + exit)
  useEffect(() => {
    const unlistenOutputPromise = listen<TerminalOutputEvent>("terminal-output", (event) => {
      writeOutput(event.payload.sessionId, event.payload.data);
    });

    const unlistenExitPromise = listen<TerminalExitEvent>("terminal-exit", (event) => {
      const sid = event.payload.sessionId;
      void closeTerminalSession(sid).then(() => {
        closeXterm(sid);
        dispatch(terminalSessionClosed(sid));
        dispatch(sessionsSessionEnded(sid));
      });
    });

    return () => {
      void unlistenOutputPromise.then((unlisten) => unlisten());
      void unlistenExitPromise.then((unlisten) => unlisten());
    };
  }, [writeOutput, closeXterm, dispatch]);

  // Open xterm instances for new sessions
  useEffect(() => {
    sessions.forEach((session) => {
      const container = containerRefs.current[session.id];
      if (container) {
        openTerminal(session.id, container);
      }
    });
  }, [sessions, openTerminal]);

  // Fit + focus active session
  useEffect(() => {
    if (!activeSessionId) return;

    const fitActive = () => refitTerminal(activeSessionId);
    fitActive();
    focusTerminal(activeSessionId);
    window.addEventListener("resize", fitActive);
    return () => window.removeEventListener("resize", fitActive);
  }, [activeSessionId, sessions.length, terminalHeight, refitTerminal, focusTerminal]);

  // Dictation injector
  useEffect(() => {
    return registerTerminalInjector((text: string) => {
      const sid = activeSessionIdRef.current;
      if (sid !== null) {
        void terminalWrite(sid, text);
      }
    });
  }, []);

  // Window focus → active terminal focus
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;

    getCurrentWindow()
      .onFocusChanged(({ payload: focused }) => {
        if (!cancelled && focused && activeSessionId !== null) {
          focusTerminal(activeSessionId);
        }
      })
      .then((fn) => {
        if (!cancelled) unlisten = fn;
        else fn();
      });

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [activeSessionId, focusTerminal]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      disposeAll();
    };
  }, [disposeAll]);

  // Create a new terminal session
  const createSession = useCallback(async () => {
    if (!workspaceRoot) return;
    const session = await createTerminalSession(workspaceRoot ?? "");
    dispatch(terminalSessionCreated(session));
    // Pi tab should not be active when switching to a terminal tab
    setActivePiSessionId(null);
  }, [dispatch, workspaceRoot]);

  // Close a terminal session
  const closeSession = useCallback(
    async (sessionId: number) => {
      await closeTerminalSession(sessionId);
      closeXterm(sessionId);
      dispatch(terminalSessionClosed(sessionId));
      dispatch(sessionsSessionEnded(sessionId));
    },
    [dispatch, closeXterm],
  );

  // Switch to a terminal session when tab clicked
  const selectSession = useCallback(
    (sessionId: number) => {
      dispatch(activeSessionChanged(sessionId));
      dispatch(userLiveSessionChanged(sessionId));
      setActivePiSessionId(null);
    },
    [dispatch],
  );

  // ── Pi tab operations ──

  const openPiTab = useCallback(() => {
    if (!workspaceRoot) return;
    piTabCounter += 1;
    const sid = `pi-session-${crypto.randomUUID()}`;
    const label = `Pi ${piTabCounter}`;

    dispatch(sessionConnecting(sid));
    setPiTabs((prev) => [...prev, { sessionId: sid, label }]);
    setActivePiSessionId(sid);

    void piRpcStartSession(sid).then(() => {
      dispatch(sessionConnected(sid));
    });
  }, [dispatch, workspaceRoot]);

  const selectPiTab = useCallback((sessionId: string) => {
    setActivePiSessionId(sessionId);
  }, []);

  const closePiTab = useCallback(
    async (sessionId: string) => {
      // If this was the active pi tab, select the next available one
      setActivePiSessionId((prev) => {
        if (prev !== sessionId) return prev;
        const remaining = piTabs.filter((t) => t.sessionId !== sessionId);
        return remaining.length > 0 ? remaining[remaining.length - 1].sessionId : null;
      });
      // Remove from piTabs
      setPiTabs((prev) => prev.filter((t) => t.sessionId !== sessionId));
      // Clean up the RPC session
      await piRpcCloseSession(sessionId);
      dispatch(sessionDisconnected(sessionId));
      dispatch(sessionRemoved(sessionId));
    },
    [dispatch, piTabs],
  );

  // Determine which viewport to show
  const showPiViewport = activePiSessionId !== null;
  const showTerminalViewport = !showPiViewport && sessions.length > 0;
  const showPlaceholder = !showPiViewport && sessions.length === 0;

  return (
    <div className="panel-body terminal-panel-body">
      <div className="terminal-layout">
        <div className="terminal-tab-column">
          {/* Tab list — terminal sessions + pi sessions */}
          {(sessions.length > 0 || piTabs.length > 0) && (
            <div className="terminal-tab-list" role="tablist" aria-label="Terminal sessions">
              {/* CLI terminal tabs */}
              {sessions.map((session) => {
                const status = sessionStatuses[session.id] ?? "unknown";
                const statusClass =
                  status === "busy"
                    ? "terminal-tab-status-busy"
                    : status === "idle"
                      ? "terminal-tab-status-idle"
                      : status === "awaiting-input"
                        ? "terminal-tab-status-awaiting-input"
                        : "terminal-tab-status-unknown";
                const isActive = !showPiViewport && activeSessionId === session.id;
                return (
                  <button
                    key={`term-${session.id}`}
                    className={`tree-button terminal-tab-button ${statusClass}${isActive ? " active" : ""}`}
                    onClick={() => selectSession(session.id)}
                    role="tab"
                    aria-selected={isActive}
                    title={
                      liveSessionId === session.id
                        ? `${formatTerminalSessionLabel(session.id)} · live source`
                        : formatTerminalSessionLabel(session.id)
                    }
                  >
                    <span className="terminal-tab-main">
                      <span className="terminal-tab-label">
                        <span className="terminal-tab-status-dot" aria-hidden="true" />
                        <span>{formatTerminalSessionLabel(session.id)}</span>
                      </span>
                      <span className="terminal-tab-meta-row">
                        {liveSessionId === session.id ? (
                          <span className="terminal-live-badge">Live</span>
                        ) : null}
                      </span>
                    </span>
                    <span
                      className="close-x"
                      onClick={(event) => {
                        event.stopPropagation();
                        void closeSession(session.id);
                      }}
                    >
                      ×
                    </span>
                  </button>
                );
              })}
              {/* Pi harness tabs */}
              {piTabs.map((tab) => {
                const isActive = showPiViewport && activePiSessionId === tab.sessionId;
                return (
                  <button
                    key={`pi-${tab.sessionId}`}
                    className={`tree-button terminal-tab-button pi-tab${isActive ? " active" : ""}`}
                    onClick={() => selectPiTab(tab.sessionId)}
                    role="tab"
                    aria-selected={isActive}
                    title="Pi Harness Session"
                  >
                    <span className="terminal-tab-main">
                      <span className="terminal-tab-label">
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
          )}
          <button
            className="terminal-add-button"
            onClick={() => void createSession()}
            disabled={!workspaceRoot}
            title="New terminal (+)"
          >
            ＋
          </button>
          <button
            className="pi-open-button"
            onClick={openPiTab}
            disabled={!workspaceRoot}
            title="New Pi Harness Session (🤖)"
          >
            🤖
          </button>
        </div>

        {/* Viewport */}
        <div className="terminal-session-stack">
          {showPiViewport && (
            <div className="pi-viewport-container">
              <PiHarnessPanel sessionId={activePiSessionId!} />
            </div>
          )}
          {showTerminalViewport && (
            sessions.map((session) => (
              <div
                key={session.id}
                className={
                  activeSessionId === session.id
                    ? "terminal-session active"
                    : "terminal-session hidden"
                }
              >
                <div
                  className="terminal-canvas"
                  ref={(node) => {
                    containerRefs.current[session.id] = node;
                  }}
                />
              </div>
            ))
          )}
          {showPlaceholder && (
            <div className="terminal-placeholder">
              <div className="terminal-line prompt">$ no terminal session</div>
              <div className="terminal-line">
                Create a terminal to run RepoHub commands inside the app.
              </div>
              <div className="terminal-line" style={{ marginTop: 8 }}>
                Or click <strong>🤖</strong> to open a Pi Harness Session.
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
