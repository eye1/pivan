import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import type { AgentStatus, TerminalSessionInfo, TerminalOutputEvent, TerminalExitEvent } from "./types";
import { formatTerminalSessionLabel, resolveTerminalCwd } from "./parsers";
import { closeTerminalSession, createTerminalSession, resizeTerminalSession, terminalWrite } from "./services/terminal";

export function TerminalPanel({
  workspaceRoot,
  activeFilePath,
  selectedTaskPath,
  terminalHeight,
  followHarness,
  autoCommitEnabled,
  isAutoCommitModeLoaded,
  activeSessionId,
  liveSessionId,
  sessionStatuses,
  setFollowHarness,
  onToggleAutoCommit,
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
  followHarness: boolean;
  autoCommitEnabled: boolean;
  isAutoCommitModeLoaded: boolean;
  activeSessionId: number | null;
  liveSessionId: number | null;
  sessionStatuses: Map<number, AgentStatus>;
  setFollowHarness: React.Dispatch<React.SetStateAction<boolean>>;
  onToggleAutoCommit: () => void;
  setActiveSessionId: React.Dispatch<React.SetStateAction<number | null>>;
  setLiveSessionId: React.Dispatch<React.SetStateAction<number | null>>;
  onSessionCreated: (sessionId: number) => void;
  onSessionSelected: (sessionId: number | null) => void;
  onSessionClosed: (sessionId: number) => void;
}) {
  const [sessions, setSessions] = useState<TerminalSessionInfo[]>([]);
  const containerRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const terminalRefs = useRef<Record<number, Terminal>>({});
  const fitAddonRefs = useRef<Record<number, FitAddon>>({});
  const lastTerminalSizeRefs = useRef<Record<number, { cols: number; rows: number }>>({});
  const fitTimeoutRefs = useRef<Record<number, number[]>>({});
  const postSyncCleanupTimeoutRefs = useRef<Record<number, number[]>>({});
  const resizeObserverRefs = useRef<Record<number, ResizeObserver>>({});
  const closeHandlerRefs = useRef<Record<number, () => void>>({});
  const sessionsRef = useRef<TerminalSessionInfo[]>([]);

  function schedulePostSyncCleanup(sessionId: number) {
    postSyncCleanupTimeoutRefs.current[sessionId]?.forEach((timeoutId) => window.clearTimeout(timeoutId));
    // Double-refresh at 40ms/120ms: xterm.js doesn't reliably re-render after sync-mode end;
    // staggered timeouts clear post-burst display artifacts.
    postSyncCleanupTimeoutRefs.current[sessionId] = [40, 120].map((delay) =>
      window.setTimeout(() => {
        const terminal = terminalRefs.current[sessionId];
        if (!terminal) {
          return;
        }

        terminal.refresh(0, Math.max(0, terminal.rows - 1));
        if (delay === 120) {
          fitSession(sessionId, false);
        }
      }, delay),
    );
  }

  useEffect(() => {
    const unlistenOutputPromise = listen<TerminalOutputEvent>("terminal-output", (event) => {
      const terminal = terminalRefs.current[event.payload.sessionId];
      if (terminal) {
        terminal.write(event.payload.data);
        // xterm.js DECRQM end-sync-mode byte match — triggers post-burst re-render cleanup.
        // Fragile: if the byte sequence splits across chunks the match misses. No better hook available.
        if (event.payload.data.includes("[?2026l")) {
          schedulePostSyncCleanup(event.payload.sessionId);
        }
      }
    });

    const unlistenExitPromise = listen<TerminalExitEvent>("terminal-exit", (event) => {
      const terminal = terminalRefs.current[event.payload.sessionId];
      terminal?.writeln("\r\n[process exited]");
    });

    return () => {
      void unlistenOutputPromise.then((unlisten) => unlisten());
      void unlistenExitPromise.then((unlisten) => unlisten());
    };
  }, []);

  function fitSession(sessionId: number, shouldFocus = false) {
    const fitAddon = fitAddonRefs.current[sessionId];
    const terminal = terminalRefs.current[sessionId];
    const container = containerRefs.current[sessionId];
    const xtermElement = terminal?.element as HTMLElement | undefined;
    if (!fitAddon || !terminal || !container || !xtermElement || container.clientWidth === 0 || container.clientHeight === 0) {
      return;
    }

    fitAddon.fit();

    const nextSize = { cols: terminal.cols, rows: terminal.rows };
    if (nextSize.cols <= 1 || nextSize.rows <= 1) {
      return;
    }

    // Direct DOM style + xterm internals: xterm.js doesn't fill its container on resize.
    // Computes exact cell height from private render internals to force correct layout.
    const cellHeight = (terminal as Terminal & { _core?: { _renderService?: { dimensions?: { css?: { cell?: { height?: number } } } } } })._core?._renderService?.dimensions?.css?.cell?.height ?? 0;
    if (cellHeight > 0) {
      const usedHeight = Math.round(nextSize.rows * cellHeight);
      xtermElement.style.position = "absolute";
      xtermElement.style.left = "0";
      xtermElement.style.right = "0";
      xtermElement.style.bottom = "0";
      xtermElement.style.height = `${usedHeight}px`;
      xtermElement.style.width = "100%";
    }

    const previousSize = lastTerminalSizeRefs.current[sessionId];
    if (!previousSize || previousSize.cols !== nextSize.cols || previousSize.rows !== nextSize.rows) {
      lastTerminalSizeRefs.current[sessionId] = nextSize;
      void resizeTerminalSession(sessionId, terminal.cols, terminal.rows);
    }

    if (shouldFocus && activeSessionId === sessionId) {
      terminal.focus();
    }
  }

  function scheduleFitSession(sessionId: number, shouldFocus = false) {
    fitTimeoutRefs.current[sessionId]?.forEach((timeoutId) => window.clearTimeout(timeoutId));

    // Four-step cascade: xterm.js sizing stabilises at unpredictable times after mount/resize;
    // a single timeout is not reliable. Keep until an xterm.js upgrade makes one-shot viable.
    const delays = [0, 40, 120, 240];
    fitTimeoutRefs.current[sessionId] = delays.map((delay) =>
      window.setTimeout(() => {
        fitSession(sessionId, shouldFocus);
      }, delay),
    );
  }

  useEffect(() => {
    sessions.forEach((session) => {
      const container = containerRefs.current[session.id];
      if (!container || terminalRefs.current[session.id]) {
        return;
      }

      const terminal = new Terminal({
        cursorBlink: true,
        fontSize: 13,
        customGlyphs: false,
        theme: {
          background: "#1e1f22",
          foreground: "#ced0d6",
          cursor: "#83acfc",
          cursorAccent: "#1e1f22",
          selectionBackground: "#2e436e",
          black: "#1e1f22",
          red: "#db5c5c",
          green: "#89cc8e",
          yellow: "#f2c55c",
          blue: "#3574f0",
          magenta: "#955ae0",
          cyan: "#60c0b5",
          white: "#ced0d6",
          brightBlack: "#5a5d63",
          brightRed: "#eb938d",
          brightGreen: "#a0dba5",
          brightYellow: "#f7de8b",
          brightBlue: "#83acfc",
          brightMagenta: "#b589ec",
          brightCyan: "#9bddd6",
          brightWhite: "#f0f1f2",
        },
      });
      const fitAddon = new FitAddon();
      const webLinksAddon = new WebLinksAddon((event, uri) => {
        event.preventDefault();
        void openUrl(uri);
      });
      terminal.loadAddon(fitAddon);
      terminal.loadAddon(webLinksAddon);
      terminal.open(container);
      terminal.onData((data) => {
        void terminalWrite(session.id, data);
      });

      terminalRefs.current[session.id] = terminal;
      fitAddonRefs.current[session.id] = fitAddon;

      const ro = new ResizeObserver(() => scheduleFitSession(session.id));
      ro.observe(container);
      resizeObserverRefs.current[session.id] = ro;

      closeHandlerRefs.current[session.id] = () => {
        fitTimeoutRefs.current[session.id]?.forEach((timeoutId) => window.clearTimeout(timeoutId));
        postSyncCleanupTimeoutRefs.current[session.id]?.forEach((timeoutId) => window.clearTimeout(timeoutId));
        resizeObserverRefs.current[session.id]?.disconnect();
        delete fitTimeoutRefs.current[session.id];
        delete postSyncCleanupTimeoutRefs.current[session.id];
        delete resizeObserverRefs.current[session.id];
        delete lastTerminalSizeRefs.current[session.id];
        terminal.dispose();
        delete terminalRefs.current[session.id];
        delete fitAddonRefs.current[session.id];
        delete closeHandlerRefs.current[session.id];
      };

      scheduleFitSession(session.id, true);
    });
  }, [sessions]);

  useEffect(() => {
    if (!activeSessionId) {
      return;
    }

    const fitActive = () => {
      scheduleFitSession(activeSessionId, true);
    };

    fitActive();
    window.addEventListener("resize", fitActive);
    return () => window.removeEventListener("resize", fitActive);
  }, [activeSessionId, sessions.length, terminalHeight]);

  useEffect(() => {
    sessionsRef.current = sessions;
  }, [sessions]);

  useEffect(() => {
    return () => {
      sessionsRef.current.forEach((session) => {
        void closeTerminalSession(session.id);
        closeHandlerRefs.current[session.id]?.();
      });
    };
  }, []);

  async function createSession(cwd?: string | null) {
    if (!workspaceRoot) {
      return;
    }

    const session = await createTerminalSession(cwd ?? workspaceRoot);
    setSessions((current) => [...current, session]);
    setActiveSessionId(session.id);
    setLiveSessionId(session.id);
    onSessionCreated(session.id);
  }

  async function closeSession(sessionId: number) {
    await closeTerminalSession(sessionId);
    closeHandlerRefs.current[sessionId]?.();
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

  return (
    <>
      <div className="panel-header editor-tabs terminal-header compact-terminal-header">
        <div className="artifact-actions compact-actions terminal-toolbar-actions terminal-toolbar-left">
          <button
            className={followHarness ? "secondary-button compact-button active-toggle" : "secondary-button compact-button"}
            onClick={() => setFollowHarness((current) => !current)}
            disabled={sessions.length === 0 || liveSessionId === null}
            title={liveSessionId === null ? "Choose a live terminal session to enable live updates" : `Live updates ${followHarness ? "on" : "off"} for selected live session`}
          >
            {followHarness ? "Live on" : "Live off"}
          </button>
          <button
            className={autoCommitEnabled ? "secondary-button compact-button active-toggle" : "secondary-button compact-button"}
            onClick={onToggleAutoCommit}
            disabled={!workspaceRoot || !isAutoCommitModeLoaded}
            title={autoCommitEnabled ? "Auto-commit on" : "Auto-commit off"}
          >
            {autoCommitEnabled ? "Auto-commit on" : "Auto-commit off"}
          </button>
          <button
            className="secondary-button compact-button"
            onClick={() => void createSession(resolveTerminalCwd(workspaceRoot, activeFilePath, selectedTaskPath))}
            disabled={!workspaceRoot}
          >
            ＋ Terminal
          </button>
        </div>
      </div>
      <div className="panel-body terminal-panel-body">
        {sessions.length === 0 ? (
          <div className="terminal-placeholder">
            <div className="terminal-line prompt">$ no terminal session</div>
            <div className="terminal-line">Create a terminal to run RepoHub commands inside the app.</div>
          </div>
        ) : (
          <div className="terminal-layout">
            <div className="terminal-tab-list" role="tablist" aria-label="Terminal sessions">
              {sessions.map((session) => {
                const status = sessionStatuses.get(session.id) ?? "unknown";
                return (
                  <button
                    key={session.id}
                    className={`tree-button terminal-tab-button terminal-tab-status-${status}${activeSessionId === session.id ? " active" : ""}`}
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
            <div className="terminal-session-stack">
              {sessions.map((session) => (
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
              ))}
            </div>
          </div>
        )}
      </div>
    </>
  );
}
