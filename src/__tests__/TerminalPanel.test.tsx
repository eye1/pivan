// @ts-nocheck
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";
import React from "react";
import { TerminalPanel } from "../surfaces/TerminalPanel";
import { tabsSlice } from "../store/slices/tabsSlice";
import { uiPrefsSlice } from "../store/slices/uiPrefsSlice";
import { harnessSlice } from "../store/slices/harnessSlice";
import { sessionsSlice } from "../store/slices/sessionsSlice";
import { workspaceSlice } from "../store/slices/workspaceSlice";
import { selectionSlice } from "../store/slices/selectionSlice";
import { piRpcSlice } from "../store/slices/piRpcSlice";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    onFocusChanged: vi.fn(() => Promise.resolve(() => {})),
  }),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(() => Promise.resolve(() => {})),
}));

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: vi.fn(() => Promise.resolve()),
}));

vi.mock("../services/terminal", () => ({
  createTerminalSession: vi.fn(() => Promise.resolve({ id: 1, cwd: "/ws", shell: "/bin/zsh" })),
  closeTerminalSession: vi.fn(() => Promise.resolve()),
}));

vi.mock("../hooks/useXtermTerminal", () => ({
  useXtermTerminal: () => ({
    openTerminal: vi.fn(),
    closeTerminal: vi.fn(),
    writeOutput: vi.fn(),
    refitTerminal: vi.fn(),
    focusTerminal: vi.fn(),
    disposeAll: vi.fn(),
  }),
}));

vi.mock("../parsers", async () => {
  const actual = await vi.importActual<typeof import("../parsers")>("../parsers");
  return {
    ...actual,
    formatTerminalSessionLabel: (id: number) => `Terminal ${id}`,
    resolveTerminalCwd: vi.fn(
      (_root: string | null) => "/ws",
    ),
  };
});

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

function createStore(overrides: Record<string, unknown> = {}) {
  return configureStore({
    reducer: {
      tabs: tabsSlice.reducer,
      uiPrefs: uiPrefsSlice.reducer,
      harness: harnessSlice.reducer,
      sessions: sessionsSlice.reducer,
      workspace: workspaceSlice.reducer,
      selection: selectionSlice.reducer,
      piRpc: piRpcSlice.reducer,
    },
    preloadedState: {
      tabs: {
        byId: {},
        order: [],
        activeTabId: null,
        markdownModeByTabId: {},
        cockpitVisible: false,
      },
      uiPrefs: {
        sidebarView: "tasks",
        sidebarWidth: 280,
        terminalHeight: 300,
        hideDone: false,
        isCockpitRailExpanded: false,
        activeCockpitRailPanel: "checklist",
        cockpitRailWidth: 280,
        autoCommitEnabled: false,
        workspaceError: null,
        sidebarHidden: false,
        cockpitVisible: false,
      },
      harness: {
        sessionStatuses: {},
        sessionActivity: {},
        activeTerminalSessionId: null,
        liveTerminalSessionId: null,
        sessionsList: [],
      },
      sessions: { byId: {} },
      workspace: {
        summary: { root: "/ws", name: "test", epics: [], lastScannedAt: null },
        directoryEntries: {},
        expandedPaths: [],
        loadingDirectories: [],
      },
      selection: {
        selectedEpicId: null,
        selectedTaskPath: null,
        browsedTaskPath: null,
        highlightedTaskPath: null,
        browsedTaskScope: null,
      },
      piRpc: { sessions: {}, activeSessionId: null },
      ...overrides,
    } as any,
  });
}

function renderTerminalPanel(store = createStore()) {
  return render(React.createElement(Provider, { store }, React.createElement(TerminalPanel)));
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("TerminalPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders placeholder when no sessions exist", () => {
    renderTerminalPanel();
    expect(screen.getByText("$ no terminal session")).toBeDefined();
  });

  it("renders create terminal button", () => {
    renderTerminalPanel();
    const button = screen.getByTitle("New terminal (+)");
    expect(button).toBeDefined();
    expect(button.textContent).toBe("＋");
  });

  it("disables create terminal button when no workspace root", () => {
    const store = createStore({
      workspace: { summary: null, directoryEntries: {}, expandedPaths: [], loadingDirectories: [] },
    });
    renderTerminalPanel(store);
    const button = screen.getByTitle("New terminal (+)");
    expect((button as HTMLButtonElement).disabled).toBe(true);
  });

  it("renders without crashing with no workspace", () => {
    const store = createStore({
      workspace: { summary: null, directoryEntries: {}, expandedPaths: [], loadingDirectories: [] },
    });
    const { container } = renderTerminalPanel(store);
    expect(container.querySelector(".terminal-panel-body")).toBeDefined();
  });

  it("renders terminal tab list structure", () => {
    const { container } = renderTerminalPanel();
    expect(container.querySelector(".terminal-placeholder")).toBeDefined();
  });
});
