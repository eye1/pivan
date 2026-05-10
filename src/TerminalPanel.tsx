import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import type { AgentStatus, TerminalSessionInfo, TerminalOutputEvent, TerminalExitEvent } from "./types";
import { formatTerminalSessionLabel, resolveTerminalCwd } from "./parsers";
import { closeTerminalSession, createTerminalSession, terminalWrite } from "./services/terminal";
import { registerTerminalInjector } from "./dictationService";
import { useXtermTerminal } from "./hooks/useXtermTerminal";

export function TerminalPanel({
  workspaceRoot,
  activeFilePath,
  selectedTaskPath,
  terminalHeight,
  activeSessionId,
  liveSessionId,
  sessionStatuses,
  setActiveSessionId,
  setLiveSessionId,
  onSessionCreated,
  onSessionSelected,
  onSessionClosed,
}: {
  workspaceRoot: string | null;
  activeFilePath: string | null;
  selectedTaskPath: string | null;
  terminalHeight: number;
  activeSessionId: number | null;
  liveSessionId: number | null;
  sessionStatuses: Record<number, AgentStatus>;
  setActiveSessionId: (sid: number | null) => void;
  setLiveSessionId: (sid: number | null) => void;
  onSessionCreated: (sessionId: number) => void;
  onSessionSelected: (sessionId: number | null) => void;
  onSessionClosed: (sessionId: number) => void;
}) {
  const [sessions, setSessions] = useState<TerminalSessionInfo[]>([]);
  const containerRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const sessionsRef = useRef<TerminalSessionInfo[]>([]);

  const { openTerminal, closeTerminal: closeXterm, writeOutput, refitTerminal, focusTerminal, disposeAll } = useXtermTerminal();

  // Refs for calling closeSession from the terminal-exit listener (defined below)
  const closeSessionRef = useRef<(sessionId: number) => Promise<void>>(async () => {});
  const activeSessionIdRef = useRef<number | null>(activeSessionId);
  useEffect(() => { activeSessionIdRef.current = activeSessionId; }, [activeSessionId]);

  // ---- terminal output listener (delegates to hook) ----

  useEffect(() => {
    const unlistenOutputPromise = listen<TerminalOutputEvent>("terminal-output", (event) => {
      writeOutput(event.payload.sessionId, event.payload.data);
    });

    const unlistenExitPromise = listen<TerminalExitEvent>("terminal-exit", (event) => {
      // Auto-close the session when the shell process exits so the user
      // doesn't see a dead zombie tab with a blinking cursor.
      void closeSessionRef.current(event.payload.sessionId);
    });

    return () => {
      void unlistenOutputPromise.then((unlisten) => unlisten());
      void unlistenExitPromise.then((unlisten) => unlisten());
    };
  }, [writeOutput]);

  // ---- open terminal instances when sessions mount ----

  useEffect(() => {
    sessions.forEach((session) => {
      const container = containerRefs.current[session.id];
      if (container) {
        openTerminal(session.id, container);
      }
    });
  }, [sessions, openTerminal]);

  // ---- refit active terminal on height/session change ----

  useEffect(() => {
    if (!activeSessionId) return;

    const fitActive = () => refitTerminal(activeSessionId);
    fitActive();
    focusTerminal(activeSessionId);
    window.addEventListener("resize", fitActive);
    return () => window.removeEventListener("resize", fitActive);
  }, [activeSessionId, sessions.length, terminalHeight, refitTerminal, focusTerminal]);

  // ---- keep sessionsRef in sync ----

  useEffect(() => {
    sessionsRef.current = sessions;
  }, [sessions]);

  // ---- dictation terminal injector ----

  useEffect(() => {
    return registerTerminalInjector((text: string) => {
      const sid = activeSessionIdRef.current;
      if (sid !== null) {
        void terminalWrite(sid, text);
      }
    });
  }, []);

  // ---- cleanup on unmount ----

  useEffect(() => {
    return () => {
      sessionsRef.current.forEach((session) => {
        void closeTerminalSession(session.id);
      });
      disposeAll();
    };
  }, [disposeAll]);

  // ---- session management ----

  async function createSession(cwd?: string | null) {
    if (!workspaceRoot) return;
    const session = await createTerminalSession(cwd ?? workspaceRoot);
    setSessions((current) => [...current, session]);
    setActiveSessionId(session.id);
    setLiveSessionId(session.id);
    onSessionCreated(session.id);
    onSessionSelected(session.id);
  }

  async function closeSession(sessionId: number) {
    await closeTerminalSession(sessionId);
    closeXterm(sessionId);
    onSessionClosed(sessionId);
    setSessions((current) => {
      const next = current.filter((session) => session.id !== sessionId);
      const fallbackSessionId = next[next.length - 1]?.id ?? null;
      const shouldReselect = activeSessionId === sessionId || liveSessionId === sessionId;
      if (activeSessionId === sessionId) {
        setActiveSessionId(fallbackSessionId);
      }
      if (liveSessionId === sessionId) {
        setLiveSessionId(fallbackSessionId);
      }
      if (shouldReselect) {
        onSessionSelected(fallbackSessionId);
      }
      return next;
    });
  }

  closeSessionRef.current = closeSession;

  // ---- render ----

  return (
    <div className="panel-body terminal-panel-body">
      <div className="terminal-layout">
        <div className="terminal-tab-column">
          {sessions.length > 0 ? (
            <div className="terminal-tab-list" role="tablist" aria-label="Terminal sessions">
              {sessions.map((session) => {
                const status = sessionStatuses[session.id] ?? "unknown";
                const statusClass =
                  status === "busy" ? "terminal-tab-status-busy" :
                  status === "idle" ? "terminal-tab-status-idle" :
                  status === "awaiting-input" ? "terminal-tab-status-awaiting-input" :
                  "terminal-tab-status-unknown";
                return (
                  <button
                    key={session.id}
                    className={`tree-button terminal-tab-button ${statusClass}${activeSessionId === session.id ? " active" : ""}`}
                    onClick={() => {
                      setActiveSessionId(session.id);
                      setLiveSessionId(session.id);
                      onSessionSelected(session.id);
                    }}
                    role="tab"
                    aria-selected={activeSessionId === session.id}
                    title={liveSessionId === session.id ? `${formatTerminalSessionLabel(session.id)} · live source` : formatTerminalSessionLabel(session.id)}
                  >
                    <span className="terminal-tab-main">
                      <span className="terminal-tab-label">
                        <span className="terminal-tab-status-dot" aria-hidden="true" />
                        {formatTerminalSessionLabel(session.id)}
                      </span>
                      <span className="terminal-tab-meta-row">
                        {liveSessionId === session.id ? <span className="terminal-live-badge">Live</span> : null}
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
            </div>
          ) : null}
          <button
            className="terminal-add-button"
            onClick={() => void createSession(resolveTerminalCwd(workspaceRoot, activeFilePath, selectedTaskPath))}
            disabled={!workspaceRoot}
            title="New terminal"
          >
            ＋
          </button>
        </div>
        <div className="terminal-session-stack">
          {sessions.length === 0 ? (
            <div className="terminal-placeholder">
              <div className="terminal-line prompt">$ no terminal session</div>
              <div className="terminal-line">Create a terminal to run RepoHub commands inside the app.</div>
            </div>
          ) : (
            sessions.map((session) => (
              <div
                key={session.id}
                className={activeSessionId === session.id ? "terminal-session active" : "terminal-session hidden"}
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
        </div>
      </div>
    </div>
  );
}
