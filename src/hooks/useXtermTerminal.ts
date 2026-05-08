import { useRef, useCallback } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { openUrl } from "@tauri-apps/plugin-opener";
import { encodeModifiedEnterSequence } from "../terminalKeyEncoding";
import { resizeTerminalSession, terminalWrite } from "../services/terminal";

// ---------------------------------------------------------------------------
// useXtermSession — owns xterm.js terminal instance lifecycle, sizing, and
// post-sync-mode cleanup. TerminalPanel.tsx only calls open/close/write.
//
// Sizing strategy: ResizeObserver on the container element calls fitSession
// directly. The cell-height hack may change the container's layout height,
// which triggers another ResizeObserver callback — the natural feedback loop
// replaces the old staggered timeout cascade. A per-session flag prevents
// re-entrant fits during a single observer tick.
//
// Fragile internals (private xterm cell-height, DECRQM byte match) are
// isolated here so the component surface stays clean.
// ---------------------------------------------------------------------------

type TerminalEntry = {
  terminal: Terminal;
  fitAddon: FitAddon;
  resizeObserver: ResizeObserver;
  fittingRef: { current: boolean }; // guards against re-entrant fits
  postSyncTimeouts: number[];
  lastSize: { cols: number; rows: number } | null;
};

const MAX_FIT_RETRIES = 4;

export function useXtermTerminal() {
  const terminalsRef = useRef<Record<number, TerminalEntry>>({});

  // ------- fit + cell-height hack -------

  const fitSession = useCallback(
    (sessionId: number, entry: TerminalEntry, shouldFocus = false, retryCount = 0) => {
      const { terminal, fitAddon, lastSize } = entry;
      const xtermElement = terminal.element as HTMLElement | undefined;
      if (!xtermElement) return;

      const container = xtermElement.parentElement;
      if (!container || container.clientWidth === 0 || container.clientHeight === 0) return;

      const prevCols = terminal.cols;
      const prevRows = terminal.rows;

      fitAddon.fit();

      const cols = terminal.cols;
      const rows = terminal.rows;
      if (cols <= 1 || rows <= 1) return;

      // Private xterm internals: compute exact cell height from the render
      // service so we can force the xterm element to fill its container.
      const cellHeight = (
        terminal as Terminal & {
          _core?: { _renderService?: { dimensions?: { css?: { cell?: { height?: number } } } } };
        }
      )._core?._renderService?.dimensions?.css?.cell?.height ?? 0;
      if (cellHeight > 0) {
        const usedHeight = Math.round(rows * cellHeight);
        xtermElement.style.position = "absolute";
        xtermElement.style.left = "0";
        xtermElement.style.right = "0";
        xtermElement.style.bottom = "0";
        xtermElement.style.height = `${usedHeight}px`;
        xtermElement.style.width = "100%";
      }

      if (!lastSize || lastSize.cols !== cols || lastSize.rows !== rows) {
        entry.lastSize = { cols, rows };
        void resizeTerminalSession(sessionId, cols, rows);
      }

      // If the fit changed dimensions and we haven't exceeded retries, the
      // cell-height hack may cause a layout shift that triggers another
      // ResizeObserver callback. But xterm's rendering may lag behind fit()
      // by a frame — schedule one rAF retry to catch late stabilization.
      const dimensionsChanged = cols !== prevCols || rows !== prevRows;
      if (dimensionsChanged && retryCount < MAX_FIT_RETRIES) {
        requestAnimationFrame(() => {
          // Re-check: only retry if the entry still exists and we haven't
          // been preempted by another fit cycle.
          if (terminalsRef.current[sessionId] !== entry) return;
          fitSession(sessionId, entry, shouldFocus, retryCount + 1);
        });
      }

      if (shouldFocus) {
        terminal.focus();
      }
    },
    [],
  );

  // ------- post-sync cleanup (DECRQM end-of-burst) -------

  const schedulePostSyncCleanup = useCallback(
    (sessionId: number, entry: TerminalEntry) => {
      entry.postSyncTimeouts.forEach((id) => window.clearTimeout(id));

      // Staggered refresh at 40ms/120ms: xterm.js doesn't reliably re-render
      // after sync-mode end; staggered timeouts clear post-burst display artifacts.
      entry.postSyncTimeouts = [40, 120].map((delay) =>
        window.setTimeout(() => {
          const terminal = entry.terminal;
          terminal.refresh(0, Math.max(0, terminal.rows - 1));
          if (delay === 120) {
            fitSession(sessionId, entry);
          }
        }, delay),
      );
    },
    [fitSession],
  );

  // ------- output handler (DECRQM detection + write) -------

  const writeOutput = useCallback(
    (sessionId: number, data: string) => {
      const entry = terminalsRef.current[sessionId];
      if (!entry) return;

      entry.terminal.write(data);

      // xterm.js DECRQM end-sync-mode byte match — triggers post-burst re-render cleanup.
      if (data.includes("\x1b[?2026l")) {
        schedulePostSyncCleanup(sessionId, entry);
      }
    },
    [schedulePostSyncCleanup],
  );

  // ------- open (create terminal on a container) -------

  const openTerminal = useCallback(
    (sessionId: number, container: HTMLDivElement) => {
      if (terminalsRef.current[sessionId]) return;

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

      terminal.attachCustomKeyEventHandler((event) => {
        if (event.type !== "keydown") return true;
        const sequence = encodeModifiedEnterSequence(event);
        if (!sequence) return true;
        event.preventDefault();
        event.stopPropagation();
        void terminalWrite(sessionId, sequence);
        return false;
      });

      terminal.onData((data) => {
        void terminalWrite(sessionId, data);
      });

      const fittingRef = { current: false };
      const entry: TerminalEntry = {
        terminal,
        fitAddon,
        resizeObserver: new ResizeObserver(() => {
          // Guard against re-entrant fits: if a fitSession() is already in
          // progress (via rAF retry chain), skip this observer callback.
          if (fittingRef.current) return;
          fittingRef.current = true;
          try {
            fitSession(sessionId, entry);
          } finally {
            fittingRef.current = false;
          }
        }),
        fittingRef,
        postSyncTimeouts: [],
        lastSize: null,
      };

      entry.resizeObserver.observe(container);
      terminalsRef.current[sessionId] = entry;

      // Initial fit — use rAF so the container has a chance to lay out first
      requestAnimationFrame(() => fitSession(sessionId, entry, true));
    },
    [fitSession],
  );

  // ------- close (dispose and clean up) -------

  const closeTerminal = useCallback((sessionId: number) => {
    const entry = terminalsRef.current[sessionId];
    if (!entry) return;

    entry.postSyncTimeouts.forEach((id) => window.clearTimeout(id));
    entry.resizeObserver.disconnect();
    entry.terminal.dispose();
    delete terminalsRef.current[sessionId];
  }, []);

  // ------- focus terminal (on creation or tab switch) -------

  const focusTerminal = useCallback((sessionId: number) => {
    const entry = terminalsRef.current[sessionId];
    if (!entry) return;
    entry.terminal.focus();
  }, []);

  // ------- refit (e.g. on terminal panel resize) -------

  const refitTerminal = useCallback(
    (sessionId: number) => {
      const entry = terminalsRef.current[sessionId];
      if (!entry) return;
      fitSession(sessionId, entry);
    },
    [fitSession],
  );

  // ------- dispose all (cleanup on unmount) -------

  const disposeAll = useCallback(() => {
    Object.keys(terminalsRef.current).forEach((id) => {
      closeTerminal(Number(id));
    });
  }, [closeTerminal]);

  return { openTerminal, closeTerminal, writeOutput, refitTerminal, focusTerminal, disposeAll };
}
