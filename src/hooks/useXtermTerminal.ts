import { useRef, useCallback } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { openUrl } from "@tauri-apps/plugin-opener";
import { encodeModifiedEnterSequence } from "../terminalKeyEncoding";
import { resizeTerminalSession, terminalWrite } from "../services/terminal";

// ---------------------------------------------------------------------------
// useXtermSession — owns xterm.js terminal instance lifecycle, sizing hacks,
// and output-burst cleanup. TerminalPanel.tsx only calls open/close/write.
//
// Fragile internals (private xterm cell-height, DECRQM byte match, staggered
// timeout cascades) are isolated here so the component surface stays clean.
// ---------------------------------------------------------------------------

type TerminalEntry = {
  terminal: Terminal;
  fitAddon: FitAddon;
  resizeObserver: ResizeObserver;
  fitTimeouts: number[];
  postSyncTimeouts: number[];
  lastSize: { cols: number; rows: number } | null;
};

export function useXtermTerminal() {
  const terminalsRef = useRef<Record<number, TerminalEntry>>({});

  // ------- fit + cell-height hack -------

  const fitSession = useCallback((sessionId: number, entry: TerminalEntry, shouldFocus = false) => {
    const { terminal, fitAddon, lastSize } = entry;
    const xtermElement = terminal.element as HTMLElement | undefined;
    if (!xtermElement) return;

    const container = xtermElement.parentElement;
    if (!container || container.clientWidth === 0 || container.clientHeight === 0) return;

    fitAddon.fit();

    const cols = terminal.cols;
    const rows = terminal.rows;
    if (cols <= 1 || rows <= 1) return;

    // Private xterm internals: compute exact cell height from the render
    // service so we can force the xterm element to fill its container.
    // Without this, xterm.js leaves gaps at the bottom on resize.
    const cellHeight = (terminal as Terminal & { _core?: { _renderService?: { dimensions?: { css?: { cell?: { height?: number } } } } } })
      ._core?._renderService?.dimensions?.css?.cell?.height ?? 0;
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

    if (shouldFocus) {
      terminal.focus();
    }
  }, []);

  // ------- staggered fit cascade -------

  const scheduleFit = useCallback((sessionId: number, entry: TerminalEntry, shouldFocus = false) => {
    entry.fitTimeouts.forEach((id) => window.clearTimeout(id));

    // Four-step cascade: xterm.js sizing stabilises at unpredictable times
    // after mount/resize; a single timeout is not reliable.
    entry.fitTimeouts = [0, 40, 120, 240].map((delay) =>
      window.setTimeout(() => fitSession(sessionId, entry, shouldFocus), delay),
    );
  }, [fitSession]);

  // ------- post-sync cleanup (DECRQM end-of-burst) -------

  const schedulePostSyncCleanup = useCallback((sessionId: number, entry: TerminalEntry) => {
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
  }, [fitSession]);

  // ------- output handler (DECRQM detection + write) -------

  const writeOutput = useCallback((sessionId: number, data: string) => {
    const entry = terminalsRef.current[sessionId];
    if (!entry) return;

    entry.terminal.write(data);

    // xterm.js DECRQM end-sync-mode byte match — triggers post-burst re-render cleanup.
    // Fragile: if the byte sequence splits across chunks the match misses. No better hook available.
    if (data.includes("\x1b[?2026l")) {
      schedulePostSyncCleanup(sessionId, entry);
    }
  }, [schedulePostSyncCleanup]);

  // ------- open (create terminal on a container) -------

  const openTerminal = useCallback((sessionId: number, container: HTMLDivElement) => {
    if (terminalsRef.current[sessionId]) return; // already open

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

    const entry: TerminalEntry = {
      terminal,
      fitAddon,
      resizeObserver: new ResizeObserver(() => scheduleFit(sessionId, entry)),
      fitTimeouts: [],
      postSyncTimeouts: [],
      lastSize: null,
    };

    entry.resizeObserver.observe(container);
    terminalsRef.current[sessionId] = entry;
    scheduleFit(sessionId, entry, true);
  }, [scheduleFit]);

  // ------- close (dispose and clean up) -------

  const closeTerminal = useCallback((sessionId: number) => {
    const entry = terminalsRef.current[sessionId];
    if (!entry) return;

    entry.fitTimeouts.forEach((id) => window.clearTimeout(id));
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

  const refitTerminal = useCallback((sessionId: number) => {
    const entry = terminalsRef.current[sessionId];
    if (!entry) return;
    scheduleFit(sessionId, entry);
  }, [scheduleFit]);

  // ------- dispose all (cleanup on unmount) -------

  const disposeAll = useCallback(() => {
    Object.keys(terminalsRef.current).forEach((id) => {
      closeTerminal(Number(id));
    });
  }, [closeTerminal]);

  return { openTerminal, closeTerminal, writeOutput, refitTerminal, focusTerminal, disposeAll };
}
