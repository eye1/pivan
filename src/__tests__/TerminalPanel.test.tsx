// @ts-nocheck
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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

const { mockPiRpcStartSession, mockPiRpcCloseSession } = vi.hoisted(() => ({
  mockPiRpcStartSession: vi.fn(() => Promise.resolve(7)),
  mockPiRpcCloseSession: vi.fn(() => Promise.resolve()),
}));

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: vi.fn(() => Promise.resolve()),
}));

vi.mock("../services/piRpc", () => ({
  piRpcStartSession: (...args: unknown[]) => mockPiRpcStartSession(...args),
  piRpcCloseSession: (...args: unknown[]) => mockPiRpcCloseSession(...args),
  piRpcSendInput: vi.fn(() => Promise.resolve()),
  piRpcSendAnswer: vi.fn(() => Promise.resolve()),
  piRpcSendAbort: vi.fn(() => Promise.resolve()),
  piRpcSendRaw: vi.fn(() => Promise.resolve()),
}));

vi.mock("../hooks/usePiRpcEvents", () => ({
  usePiRpcEvents: vi.fn(),
}));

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
        autoOpenCockpit: true,
        notifications: [],
        workspaceError: null,
        sidebarHidden: false,
        cockpitVisible: false,
        recentsPickerVisible: false,
      },
      harness: {
        sessionStatuses: {},
        sessionActivity: {},
        liveTerminalSessionId: null,
        piRpcSessionIds: [],
        piRpcSessionIdByBridgeId: {},
        lastTaskActivatedAt: null,
      },
      sessions: { byId: {} },
      workspace: {
        summary: { root: "/ws", epics: [], repos: [] },
        directoryEntries: {},
        expandedPaths: [],
        loadingDirectories: [],
      },
      selection: {
        epicId: null,
        taskPath: null,
        browsedPath: null,
      },
      piRpc: { sessions: {} },
      ...overrides,
    } as any,
  });
}

function renderTerminalPanel(store = createStore()) {
  return {
    store,
    ...render(React.createElement(Provider, { store }, React.createElement(TerminalPanel))),
  };
}

describe("TerminalPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPiRpcStartSession.mockResolvedValue(7);
  });

  it("renders Pi placeholder when no sessions exist", () => {
    renderTerminalPanel();
    expect(screen.getByText("No Pi session open")).toBeDefined();
  });

  it("renders Pi session button", () => {
    renderTerminalPanel();
    const button = screen.getByTitle("New Pi Harness Session");
    expect(button).toBeDefined();
    expect(button.textContent).toBe("🤖");
  });

  it("disables Pi session button when no workspace root", () => {
    const store = createStore({
      workspace: { summary: null, directoryEntries: {}, expandedPaths: [], loadingDirectories: [] },
    });
    renderTerminalPanel(store);
    const button = screen.getByTitle("New Pi Harness Session");
    expect((button as HTMLButtonElement).disabled).toBe(true);
  });

  it("opens a Pi tab and registers its cockpit session ID", async () => {
    const { store } = renderTerminalPanel();
    fireEvent.click(screen.getByTitle("New Pi Harness Session"));

    await waitFor(() => expect(mockPiRpcStartSession).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByText("Pi 1")).toBeDefined());

    const state = store.getState() as any;
    expect(state.harness.piRpcSessionIds).toEqual([7]);
    expect(state.harness.liveTerminalSessionId).toBe(7);
  });

  it("renders without crashing with no workspace", () => {
    const store = createStore({
      workspace: { summary: null, directoryEntries: {}, expandedPaths: [], loadingDirectories: [] },
    });
    const { container } = renderTerminalPanel(store);
    expect(container.querySelector(".terminal-panel-body")).toBeDefined();
  });
});
