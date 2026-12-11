import { useState } from "react";
import { assert, describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { combineReducers, configureStore } from "@reduxjs/toolkit";
import {
  installResizeObserverMock,
  makeEpicSummary,
  makeWorkspaceSummary,
  renderWithProviders,
} from "./test-utils";
import { savePinnedSessions } from "../features/session-launch/adapters/pinnedSessionsStorage";
import {
  PiSessionHarnessDock,
  PiSessionShellProvider,
  PiSessionsSidebarPane,
} from "../surfaces/PiSessionPanel";
import { usePiSessionShell } from "../features/session-launch/hooks/usePiSessionShell";
import { tabsSlice, userTabActivated } from "../features/editor/state/tabsSlice";
import { selectCockpitTaskPath } from "../features/cockpit/state/cockpitSelectors";
import type { RootState } from "../store/store";
import { uiPrefsSlice } from "../store/slices/uiPrefsSlice";
import {
  harnessSlice,
  piRpcSessionRegistered,
  userLiveSessionChanged,
} from "../store/slices/harnessSlice";
import { sessionsSlice, taskRemembered } from "../store/slices/sessionsSlice";
import { workspaceSlice } from "../features/workspace/state/workspaceSlice";
import { selectionSlice } from "../features/workspace/state/selectionSlice";
import { piRpcSlice } from "../features/session-interaction/state/piRpcSlice";
import { LIVE_COCKPIT_TAB_ID } from "../shared/editorTabs";
import { handlePiRpcResponse } from "../features/session-events/application/response";
import { createSessionFacts } from "../features/session-events/events/factsAdapter";
import type { usePiRpcEvents } from "../hooks/usePiRpcEvents";
import type * as PiRpc from "../services/piRpc";
import type { PiRpcResponsePayload } from "../types/piRpc";

const {
  mockPiRpcStartSession,
  mockPiRpcCloseSession,
  mockPiRpcSendRaw,
  mockPiRpcSendRawAndWaitForResponsePayload,
  mockPiRpcSendInput,
  mockPiRpcLoadSessionActivity,
  mockPiRpcResolveSessionPath,
  mockPiRpcGetAvailableModelsSnapshot,
  mockPiRpcGetSettingsSnapshot,
  mockUsePiRpcEvents,
} = vi.hoisted(() => ({
  mockPiRpcStartSession: vi.fn<typeof PiRpc.piRpcStartSession>(async () => 7),
  mockPiRpcCloseSession: vi.fn<typeof PiRpc.piRpcCloseSession>(async () => {}),
  mockPiRpcSendRaw: vi.fn<typeof PiRpc.piRpcSendRaw>(async () => {}),
  mockPiRpcSendRawAndWaitForResponsePayload: vi.fn<
    typeof PiRpc.piRpcSendRawAndWaitForResponsePayload
  >(async () => ({ sessionId: "s1", command: "set_session_name", data: {}, success: true })),
  mockPiRpcSendInput: vi.fn<typeof PiRpc.piRpcSendInput>(async () => {}),
  mockPiRpcLoadSessionActivity: vi.fn<typeof PiRpc.piRpcLoadSessionActivity>(async () => ({
    sessionPath: "/tmp/session.jsonl",
    entries: [],
  })),
  mockPiRpcResolveSessionPath: vi.fn<typeof PiRpc.piRpcResolveSessionPath>(),
  mockPiRpcGetAvailableModelsSnapshot: vi.fn<typeof PiRpc.piRpcGetAvailableModelsSnapshot>(
    async () => ({ models: [] }),
  ),
  mockPiRpcGetSettingsSnapshot: vi.fn<typeof PiRpc.piRpcGetSettingsSnapshot>(async () => ({
    settings: { thinkingLevels: ["off", "minimal", "low", "medium", "high", "xhigh"] },
  })),
  mockUsePiRpcEvents: vi.fn<typeof usePiRpcEvents>(),
}));

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: vi.fn(() => Promise.resolve()),
}));

vi.mock("../services/piRpc", () => ({
  piRpcGetAvailableThinkingLevels: vi.fn(async () => ({
    levels: ["off", "low", "medium", "high", "xhigh"],
  })),
  piRpcStartSession: mockPiRpcStartSession,
  piRpcCloseSession: mockPiRpcCloseSession,
  piRpcSendInput: mockPiRpcSendInput,
  piRpcCreateTempImageAttachment: vi.fn(async () => ({
    id: "image-1",
    name: "clip.png",
    mimeType: "image/png",
    byteSize: 3,
    tempPath: "/tmp/clip.png",
  })),
  piRpcDeleteTempImageAttachment: vi.fn(async () => true),
  piRpcLoadSessionActivity: mockPiRpcLoadSessionActivity,
  piRpcResolveSessionPath: mockPiRpcResolveSessionPath,
  piRpcUpdateSessionShellContext: vi.fn(async () => undefined),
  piRpcSendAnswer: vi.fn(() => Promise.resolve()),
  piRpcSendAbort: vi.fn(() => Promise.resolve()),
  piRpcSendRaw: mockPiRpcSendRaw,
  piRpcSendRawAndWaitForResponse: async (
    ...args: Parameters<typeof PiRpc.piRpcSendRawAndWaitForResponse>
  ) => {
    const [sessionId, json] = args;
    if (!json.includes("set_session_name")) {
      await mockPiRpcSendRaw(sessionId, json);
    }
    return mockPiRpcSendRawAndWaitForResponsePayload(...args);
  },
  piRpcSendRawAndWaitForResponsePayload: mockPiRpcSendRawAndWaitForResponsePayload,
  piRpcGetAvailableModelsSnapshot: mockPiRpcGetAvailableModelsSnapshot,
  piRpcGetSettingsSnapshot: mockPiRpcGetSettingsSnapshot,
}));

vi.mock("../hooks/usePiRpcEvents", () => ({
  usePiRpcEvents: mockUsePiRpcEvents,
}));

vi.mock("../services/devBridgeEvents", () => ({
  onDevBridgeCommand: vi.fn(() => Promise.resolve(() => undefined)),
}));

const panelReducer = combineReducers({
  tabs: tabsSlice.reducer,
  uiPrefs: uiPrefsSlice.reducer,
  harness: harnessSlice.reducer,
  sessions: sessionsSlice.reducer,
  workspace: workspaceSlice.reducer,
  selection: selectionSlice.reducer,
  piRpc: piRpcSlice.reducer,
});
type PanelState = ReturnType<typeof panelReducer>;

type PanelFixture = { [K in keyof PanelState]?: Partial<PanelState[K]> };

function createStore(overrides: Record<string, unknown> & Pick<PanelFixture, "uiPrefs"> = {}) {
  const preloadedState: PanelFixture = {
    tabs: {
      byId: {},
      order: [],
      activeTabId: null,
      markdownModeByTabId: {},
    },

    harness: {
      sessionStatuses: {},
      liveCockpitSessionId: null,
      piRpcSessionIds: [],
      piRpcSessionIdByCockpitId: {},
      piRpcSessionLabelByCockpitId: {},
      piRpcSessionContextByCockpitId: {},
    },
    sessions: { byId: {} },
    workspace: {
      ...workspaceSlice.getInitialState(),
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
    uiPrefs: {
      ...uiPrefsSlice.reducer(undefined, { type: "@@INIT" }),
      sidebarWidth: 280,
      ...overrides.uiPrefs,
    },
  };
  return configureStore({
    reducer: panelReducer,
    preloadedState: preloadedState as Partial<PanelState>,
  });
}

function PiSessionPanelHarness({
  resumeLabel = "Previous session",
  selectedLabel,
}: {
  resumeLabel?: string;
  selectedLabel?: string;
}) {
  const { canOpenPiSession, openPiSession } = usePiSessionShell();
  return (
    <>
      <button
        type="button"
        onClick={() => openPiSession({ showCockpit: true })}
        disabled={!canOpenPiSession}
        title="New Pi Harness Session"
      >
        🤖
      </button>
      <button
        type="button"
        onClick={() =>
          openPiSession({
            showCockpit: true,
            overrides: { model: { provider: "openai", id: "gpt-5" } },
          })
        }
        disabled={!canOpenPiSession}
        title="New Pi Session with Model Override"
      >
        🤖+M
      </button>
      <button
        type="button"
        onClick={() =>
          openPiSession({
            showCockpit: true,
            overrides: { thinkingLevel: "high" },
          })
        }
        disabled={!canOpenPiSession}
        title="New Pi Session with Thinking Override"
      >
        🤖+T
      </button>
      <button
        type="button"
        onClick={() =>
          openPiSession({
            showCockpit: true,
            label: "Harness sync repair",
            sessionName: "Harness sync repair",
            initialPrompt: "Repair harness sync drift",
            overrides: { model: { provider: "openai", id: "gpt-5" } },
          })
        }
        disabled={!canOpenPiSession}
        title="New Pi Session with Initial Prompt"
      >
        🤖+P
      </button>
      <button
        type="button"
        onClick={() =>
          openPiSession({
            showCockpit: true,
            openResumePicker: true,
            overrides: { thinkingLevel: "high" },
          })
        }
        disabled={!canOpenPiSession}
        title="New Pi Session with Resume Picker"
      >
        🤖+R
      </button>
      <button
        type="button"
        onClick={() =>
          openPiSession({
            showCockpit: true,
            label: selectedLabel,
            resumeSession: {
              id: "session-1",
              path: "/tmp/session.jsonl",
              label: resumeLabel,
              timestamp: "2026-07-22T10:00:00Z",
            },
            overrides: {
              model: { provider: "openai", id: "gpt-5" },
              thinkingLevel: "high",
            },
          })
        }
        disabled={!canOpenPiSession}
        title="New Pi Session with Selected Resume"
      >
        🤖+SR
      </button>
      <PiSessionsSidebarPane />
      <PiSessionHarnessDock />
    </>
  );
}

function openSessions() {
  return within(screen.getByRole("tabpanel", { name: "Open" }));
}

function showPinnedSessions() {
  fireEvent.click(screen.getByRole("tab", { name: "Pinned" }));
  return within(screen.getByRole("tabpanel", { name: "Pinned" }));
}

const epicPin = {
  path: "/tmp/pinned.jsonl",
  label: "Pinned assistant",
  kind: "epic",
  epicId: "E0005",
} as const;

function pinnedWorkspace() {
  return makeWorkspaceSummary({
    root: "/ws",
    epics: [makeEpicSummary({ id: "E0005", slug: "smoke" })],
  });
}

function renderPiSessionPanel(store = createStore(), resumeLabel?: string, selectedLabel?: string) {
  return {
    ...renderWithProviders(
      <PiSessionShellProvider>
        <PiSessionPanelHarness resumeLabel={resumeLabel} selectedLabel={selectedLabel} />
      </PiSessionShellProvider>,
      { store },
    ),
    store,
  };
}

function PiSessionPanelHarnessWithDockToggle() {
  const [showSessionRail, setShowSessionRail] = useState(true);
  const { canOpenPiSession, openPiSession } = usePiSessionShell();
  return (
    <>
      <button
        type="button"
        onClick={() => openPiSession({ showCockpit: true })}
        disabled={!canOpenPiSession}
        title="New Pi Harness Session"
      >
        🤖
      </button>
      <PiSessionsSidebarPane />
      <button type="button" onClick={() => setShowSessionRail(false)}>
        General rail
      </button>
      <button type="button" onClick={() => setShowSessionRail(true)}>
        Session rail
      </button>
      {showSessionRail ? <PiSessionHarnessDock /> : <section>General cockpit content</section>}
    </>
  );
}

function renderPiSessionPanelWithDockToggle(store = createStore()) {
  return {
    ...renderWithProviders(
      <PiSessionShellProvider>
        <PiSessionPanelHarnessWithDockToggle />
      </PiSessionShellProvider>,
      { store },
    ),
    store,
  };
}

function getActivePiTextarea(): HTMLTextAreaElement {
  const textarea = document.querySelector(".pi-session.active .pi-input-textarea");
  if (!(textarea instanceof HTMLTextAreaElement)) throw new Error("Active Pi textarea not found");
  return textarea;
}

function getActiveSendButton(): HTMLButtonElement {
  const button = document.querySelector(".pi-session.active .pi-input-bar button");
  if (!(button instanceof HTMLButtonElement)) throw new Error("Active Pi send button not found");
  return button;
}

async function waitForActivePiTextarea(): Promise<HTMLTextAreaElement> {
  await waitFor(() =>
    expect(document.querySelector(".pi-session.active .pi-input-textarea")).toBeTruthy(),
  );
  return getActivePiTextarea();
}

function deferredStartup() {
  let resolve!: (cockpitSessionId: number) => void;
  const promise = new Promise<number>((finish) => {
    resolve = finish;
  });
  return { promise, resolve };
}

describe("PiSessionPanel", () => {
  afterEach(() => {
    localStorage.removeItem("pivan.pinned-ai-sessions.%2Fws");
    vi.restoreAllMocks();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    installResizeObserverMock();
    mockPiRpcStartSession.mockResolvedValue(7);
    mockPiRpcSendRaw.mockResolvedValue(undefined);
    mockPiRpcSendRawAndWaitForResponsePayload.mockImplementation(async (sessionId, json) => ({
      sessionId,
      command: JSON.parse(json).type,
      success: true,
      data:
        JSON.parse(json).type === "get_available_thinking_levels"
          ? { levels: ["off", "low", "medium", "high"] }
          : { model: { provider: "fixture", id: "saved-B" }, thinkingLevel: "high" },
    }));
    mockPiRpcLoadSessionActivity.mockResolvedValue({
      sessionPath: "/tmp/session.jsonl",
      entries: [],
      savedSettings: { model: { provider: "fixture", id: "saved-B" }, thinkingLevel: "high" },
    });
    mockPiRpcGetAvailableModelsSnapshot.mockResolvedValue({ models: [] });
    mockPiRpcGetSettingsSnapshot.mockResolvedValue({
      settings: { thinkingLevels: ["off", "minimal", "low", "medium", "high", "xhigh"] },
    });
    mockUsePiRpcEvents.mockImplementation((...args) => {
      const onResponseListenerReady = args[5];
      onResponseListenerReady?.();
    });
  });

  it("renders Pi placeholder when no sessions exist", () => {
    renderPiSessionPanel();
    expect(screen.getByText("No AI session open")).toBeDefined();
  });

  it("pins only eligible rows without selecting them and selects an open pin without launching", async () => {
    const store = createStore();
    store.dispatch(workspaceSlice.actions.workspaceLoaded(pinnedWorkspace()));
    const sessions = [
      { id: 21, label: epicPin.label, role: "epic", path: epicPin.path },
      { id: 22, label: "Plain", role: "other", path: "/tmp/plain.jsonl" },
      { id: 23, label: "Creating", role: "creator", path: "/tmp/create.jsonl" },
      { id: 24, label: "Implementing", role: "task", path: "/tmp/task.jsonl" },
      { id: 25, label: "No history yet", role: "other", path: null },
    ] as const;
    for (const { id, label, role, path } of sessions) {
      const rpcSessionId = `registered-${id}`;
      store.dispatch(
        piRpcSessionRegistered({
          cockpitSessionId: id,
          rpcSessionId,
          label,
          launchIdentity: { role, epicId: role === "epic" ? "E0005" : undefined },
        }),
      );
      store.dispatch(piRpcSlice.actions.sessionConnecting(rpcSessionId));
      store.dispatch(
        piRpcSlice.actions.sessionPathUpdated({ sessionId: rpcSessionId, sessionPath: path }),
      );
    }
    store.dispatch(userLiveSessionChanged(22));
    renderPiSessionPanel(store);
    expect(openSessions().getAllByRole("button", { name: /^Pin / })).toHaveLength(2);
    const pin = openSessions().getByRole("button", { name: `Pin ${epicPin.label}` });
    fireEvent.blur(window);
    pin.focus();
    expect(pin).toHaveFocus();
    fireEvent.keyDown(pin, { key: "Enter" });
    fireEvent.click(pin);
    expect(store.getState().harness.liveCockpitSessionId).toBe(22);
    expect(openSessions().getByRole("button", { name: `Unpin ${epicPin.label}` })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    const pinned = showPinnedSessions();
    expect(pinned.getByRole("heading", { name: "E0005 · smoke" })).toBeVisible();
    const openPin = pinned.getByRole("button", { name: epicPin.label, description: "Open" });
    fireEvent.click(openPin);
    expect(openPin).toHaveAttribute("aria-current", "true");
    expect(store.getState().harness.liveCockpitSessionId).toBe(21);
    expect(mockPiRpcStartSession).not.toHaveBeenCalled();
    fireEvent.click(pinned.getByRole("button", { name: `Unpin ${epicPin.label}` }));
    expect(pinned.getByText("No pinned sessions")).toBeVisible();
    fireEvent.click(screen.getByRole("tab", { name: "Open" }));
    expect(openSessions().getAllByRole("tab")).toHaveLength(sessions.length);
  });

  it("renders a single heading for each interleaved epic and Other in Pinned", async () => {
    const entries = [
      "E0005",
      "E0005",
      "E0007",
      undefined,
      "E0005",
      "E0009",
      "E0005",
      undefined,
    ].map((epicId, index) => ({
      ...epicPin,
      path: `/tmp/pin-${index}.jsonl`,
      label: `Pin ${index}`,
      epicId,
    }));
    savePinnedSessions("/ws", entries);
    mockPiRpcResolveSessionPath.mockImplementation(async (path) => path ?? null);
    const store = createStore();
    const workspace = pinnedWorkspace();
    store.dispatch(
      workspaceSlice.actions.workspaceLoaded({
        ...workspace,
        epics: [...workspace.epics, makeEpicSummary({ id: "E0007", slug: "second" })],
      }),
    );
    renderPiSessionPanel(store);

    const pinned = showPinnedSessions();
    expect(pinned.getAllByRole("heading").map((heading) => heading.textContent)).toEqual([
      "E0005 · smoke",
      "E0007 · second",
      "E0009",
      "Other",
    ]);
    await waitFor(() => {
      const rows = pinned.getAllByRole("button", { name: /^Pin \d+$/, description: "Closed" });
      expect(rows.map((row) => row.getAttribute("aria-label"))).toEqual([
        "Pin 0",
        "Pin 1",
        "Pin 4",
        "Pin 6",
        "Pin 2",
        "Pin 5",
        "Pin 3",
        "Pin 7",
      ]);
    });
  });

  it("keeps a pin's refreshed label and epic after close and restores the group when reopened", async () => {
    savePinnedSessions("/ws", [{ ...epicPin, epicId: "E0007" }]);
    mockPiRpcResolveSessionPath.mockResolvedValue(epicPin.path);
    const store = createStore();
    store.dispatch(workspaceSlice.actions.workspaceLoaded(pinnedWorkspace()));
    store.dispatch(
      piRpcSessionRegistered({
        cockpitSessionId: 21,
        rpcSessionId: "epic-session",
        label: epicPin.label,
        launchIdentity: { role: "epic", epicId: "E0005" },
      }),
    );
    store.dispatch(piRpcSlice.actions.sessionConnecting("epic-session"));
    store.dispatch(
      piRpcSlice.actions.sessionPathUpdated({
        sessionId: "epic-session",
        sessionPath: epicPin.path,
      }),
    );
    renderPiSessionPanel(store);
    act(() =>
      store.dispatch(
        harnessSlice.actions.piRpcSessionLabelChanged({
          cockpitSessionId: 21,
          label: "Renamed assistant",
        }),
      ),
    );
    fireEvent.click(openSessions().getByRole("button", { name: "Close Renamed assistant" }));
    await waitFor(() => expect(openSessions().getByText("No AI sessions")).toBeVisible());
    const pinned = showPinnedSessions();
    const closed = await pinned.findByRole("button", {
      name: "Renamed assistant",
      description: "Closed",
    });
    expect(closed).toBeVisible();
    expect(pinned.getAllByRole("heading").map((heading) => heading.textContent)).toEqual([
      "E0005 · smoke",
    ]);
    fireEvent.click(closed);
    await pinned.findByRole("button", { name: "Renamed assistant", description: "Open" });
    fireEvent.click(screen.getByRole("tab", { name: "Open" }));
    expect(openSessions().getByRole("heading", { name: "E0005 · smoke" })).toBeVisible();
  });

  it("resumes the exact pinned file with its epic identity and keeps Pinned selected", async () => {
    savePinnedSessions("/ws", [epicPin]);
    mockPiRpcResolveSessionPath.mockResolvedValue(epicPin.path);
    mockPiRpcLoadSessionActivity.mockResolvedValue({
      sessionPath: epicPin.path,
      entries: [],
      savedEpicGrouping: { workspaceRoot: "/ws", epicId: null, displayType: "epic" },
      savedSettings: { model: { provider: "fixture", id: "saved-B" }, thinkingLevel: "high" },
    });
    const store = createStore();
    store.dispatch(workspaceSlice.actions.workspaceLoaded(pinnedWorkspace()));
    renderPiSessionPanel(store);
    const pinned = showPinnedSessions();
    const closed = await pinned.findByRole("button", {
      name: epicPin.label,
      description: "Closed",
    });
    fireEvent.click(closed);
    await waitFor(() =>
      expect(mockPiRpcStartSession).toHaveBeenCalledWith(expect.any(String), undefined, {
        sessionContext: null,
        displayType: "epic",
        sessionPath: epicPin.path,
      }),
    );
    expect(mockPiRpcLoadSessionActivity).toHaveBeenCalledWith(epicPin.path);
    expect(mockPiRpcResolveSessionPath).toHaveBeenCalledTimes(2);
    const opened = await pinned.findByRole("button", { name: epicPin.label, description: "Open" });
    expect(opened).toHaveAttribute("aria-current", "true");
    expect(mockPiRpcSendInput).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("tab", { name: "Open" }));
    expect(openSessions().getByRole("heading", { name: "E0005 · smoke" })).toBeVisible();
    expect(
      openSessions().getByRole("tab", { name: new RegExp(epicPin.label) }),
    ).toHaveAccessibleDescription("Epic assistant");
  });

  it("keeps missing pins visible and unpinnable without offering resume", async () => {
    savePinnedSessions("/ws", [epicPin]);
    mockPiRpcResolveSessionPath.mockResolvedValue(null);
    renderPiSessionPanel();
    const pinned = showPinnedSessions();
    const missing = await pinned.findByRole("button", {
      name: epicPin.label,
      description: "Session file unavailable",
    });
    expect(missing).toBeDisabled();
    expect(mockPiRpcStartSession).not.toHaveBeenCalled();
    fireEvent.click(pinned.getByRole("button", { name: `Unpin ${epicPin.label}` }));
    expect(pinned.getByText("No pinned sessions")).toBeVisible();
  });

  it("ignores a pending pinned resume after a workspace change", async () => {
    savePinnedSessions("/ws", [epicPin]);
    let resolve!: (path: string) => void;
    const lookup = new Promise<string>((done) => {
      resolve = done;
    });
    mockPiRpcResolveSessionPath.mockResolvedValueOnce(epicPin.path).mockReturnValueOnce(lookup);
    const { store } = renderPiSessionPanel();
    const pinned = showPinnedSessions();
    fireEvent.click(
      await pinned.findByRole("button", { name: epicPin.label, description: "Closed" }),
    );
    act(() =>
      store.dispatch(
        workspaceSlice.actions.workspaceLoaded(makeWorkspaceSummary({ root: "/different" })),
      ),
    );
    await act(async () => resolve(epicPin.path));
    expect(pinned.getByText("No pinned sessions")).toBeVisible();
    expect(mockPiRpcStartSession).not.toHaveBeenCalled();
  });

  it("renders Pi session button", () => {
    renderPiSessionPanel();
    const button = screen.getByTitle("New Pi Harness Session");
    expect(button).toBeDefined();
    expect(button.textContent).toBe("🤖");
  });

  it("disables Pi session button when no workspace root", () => {
    const store = createStore({
      workspace: { summary: null, directoryEntries: {}, expandedPaths: [], loadingDirectories: [] },
    });
    renderPiSessionPanel(store);
    const button = screen.getByTitle("New Pi Harness Session");
    expect((button as HTMLButtonElement).disabled).toBe(true);
  });

  it("opens a Pi tab and registers its cockpit session ID", async () => {
    const { store } = renderPiSessionPanel();
    fireEvent.click(screen.getByTitle("New Pi Harness Session"));

    await waitFor(() => expect(mockPiRpcStartSession).toHaveBeenCalled());
    await waitFor(() => expect(openSessions().getByRole("tab")).toBeDefined());

    const state = store.getState();
    expect(state.harness.piRpcSessionIds).toEqual([7]);
    expect(state.harness.liveCockpitSessionId).toBe(7);
  });

  it.each(["New Pi Harness Session", "New Pi Session with Selected Resume"])(
    "keeps the selected task's tab and Cockpit in sync when %s connects in the background",
    async (launchButton) => {
      const startup = deferredStartup();
      mockPiRpcStartSession.mockReturnValueOnce(startup.promise);
      const store = createStore();
      store.dispatch(
        piRpcSessionRegistered({
          cockpitSessionId: 3,
          rpcSessionId: "chosen",
          label: "Chosen task",
        }),
      );
      store.dispatch(taskRemembered({ sessionId: 3, taskPath: "/ws/epics/E0001/T0001-chosen" }));
      store.dispatch(userLiveSessionChanged(3));
      renderPiSessionPanel(store);
      fireEvent.click(screen.getByTitle(launchButton));
      const chosen = openSessions().getByRole("tab", { name: /Chosen task/ });
      const pending = openSessions()
        .getAllByRole("tab")
        .find((tab) => tab !== chosen)!;
      expect(pending).toHaveAttribute("aria-selected", "true");
      fireEvent.click(chosen);
      expect(chosen).toHaveAttribute("aria-selected", "true");

      await act(async () => startup.resolve(7));
      await waitFor(() => expect(store.getState().harness.piRpcSessionIds).toContain(7));
      expect(chosen).toHaveAttribute("aria-selected", "true");
      expect(selectCockpitTaskPath(store.getState() as RootState)).toBe(
        "/ws/epics/E0001/T0001-chosen",
      );
      expect(pending).toHaveAttribute("aria-selected", "false");

      fireEvent.click(pending);
      expect(pending).toHaveAttribute("aria-selected", "true");
      expect(store.getState().harness.liveCockpitSessionId).toBe(7);
    },
  );

  it("keeps editor navigation while the already-selected pending tab connects", async () => {
    const startup = deferredStartup();
    mockPiRpcStartSession.mockReturnValueOnce(startup.promise);
    const { store } = renderPiSessionPanel();
    fireEvent.click(screen.getByTitle("New Pi Harness Session"));
    const file = "project-file:/ws/README.md";
    act(() => store.dispatch(userTabActivated(file)));
    const activation = store.getState().tabs.activationRequestId;

    await act(async () => startup.resolve(7));

    expect(store.getState().tabs).toMatchObject({
      activeTabId: file,
      activationRequestId: activation,
    });
    expect(store.getState().harness.liveCockpitSessionId).toBe(7);
    expect(openSessions().getByRole("tab")).toHaveAttribute("aria-selected", "true");
  });

  it("lands the newest launch when the older one connects last, even after clicking the pending tab", async () => {
    const first = deferredStartup();
    const second = deferredStartup();
    mockPiRpcStartSession.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { store } = renderPiSessionPanel();
    const start = screen.getByTitle("New Pi Harness Session");
    fireEvent.click(start);
    fireEvent.click(start);
    const selected = openSessions().getByRole("tab", { selected: true });
    fireEvent.click(selected);

    await act(async () => second.resolve(8));
    expect(store.getState().harness.liveCockpitSessionId).toBe(8);
    await act(async () => first.resolve(7));

    expect(store.getState().harness.piRpcSessionIds).toEqual([8, 7]);
    expect(store.getState().harness.liveCockpitSessionId).toBe(8);
    expect(openSessions().getByRole("tab", { selected: true })).toBe(selected);
  });

  it.each([
    "New Pi Harness Session",
    "New Pi Session with Resume Picker",
    "New Pi Session with Selected Resume",
  ])("projects rejected startup for %s without registering a ghost session", async (title) => {
    mockPiRpcStartSession.mockRejectedValueOnce(
      "Bundled Pi entrypoint missing: /diagnostic/cli.js",
    );
    const { store } = renderPiSessionPanel();
    fireEvent.click(screen.getByTitle(title));
    await waitFor(() => {
      const session = Object.values(store.getState().piRpc.sessions)[0];
      expect(session).toMatchObject({
        status: "error",
        isConnected: false,
        isRunning: false,
        error: expect.stringContaining("Bundled Pi entrypoint missing: /diagnostic/cli.js"),
      });
    });
    expect(document.querySelector(".pi-error-banner")?.textContent).toContain(
      "Bundled Pi entrypoint missing",
    );
    expect(screen.queryByText("Connecting…")).toBeNull();
    expect(openSessions().getAllByRole("tab")).toHaveLength(1);
    expect(store.getState().harness.piRpcSessionIds).toEqual([]);
    expect(mockPiRpcSendRawAndWaitForResponsePayload).not.toHaveBeenCalled();
    expect(mockPiRpcSendRaw).not.toHaveBeenCalled();
    expect(mockPiRpcSendInput).not.toHaveBeenCalled();
  });

  it("does not recreate a closed session when pending startup rejects", async () => {
    let rejectStart!: (reason: unknown) => void;
    mockPiRpcStartSession.mockReturnValueOnce(
      new Promise<number>((_resolve, reject) => {
        rejectStart = reject;
      }),
    );
    const { store } = renderPiSessionPanel();
    fireEvent.click(screen.getByTitle("New Pi Session with Resume Picker"));
    fireEvent.click(screen.getByRole("button", { name: /^Close Pi \d+$/ }));
    await act(async () => rejectStart(new Error("late startup failure")));
    expect(store.getState().piRpc.sessions).toEqual({});
    expect(store.getState().harness.piRpcSessionIds).toEqual([]);
    expect(openSessions().queryByRole("tab")).toBeNull();
    expect(mockPiRpcSendRaw).not.toHaveBeenCalled();
  });

  it("does not recreate a closed session when pending startup succeeds", async () => {
    let resolveStart!: (cockpitSessionId: number) => void;
    mockPiRpcStartSession.mockReturnValueOnce(
      new Promise<number>((resolve) => {
        resolveStart = resolve;
      }),
    );
    const { store } = renderPiSessionPanel();
    fireEvent.click(screen.getByTitle("New Pi Session with Resume Picker"));
    const sessionId = mockPiRpcStartSession.mock.calls[0][0];
    fireEvent.click(screen.getByRole("button", { name: /^Close Pi \d+$/ }));
    await waitFor(() => expect(mockPiRpcCloseSession).toHaveBeenCalledWith(sessionId));
    expect(store.getState().harness.piRpcSessionIds).toEqual([]);
    expect(openSessions().queryByRole("tab")).toBeNull();

    await act(async () => resolveStart(7));

    expect.soft(store.getState().piRpc.sessions).toEqual({});
    expect.soft(store.getState().harness.piRpcSessionIds).toEqual([]);
    expect.soft(store.getState().harness.liveCockpitSessionId).toBeNull();
    expect.soft(openSessions().queryByRole("tab")).toBeNull();
    expect.soft(mockPiRpcSendRawAndWaitForResponsePayload).not.toHaveBeenCalled();
    expect.soft(mockPiRpcSendRaw).not.toHaveBeenCalled();
    expect.soft(mockPiRpcSendInput).not.toHaveBeenCalled();
  });

  it("does not send a default model after closing during capability lookup", async () => {
    let resolveModels!: (value: { models: { provider: string; id: string }[] }) => void;
    mockPiRpcGetAvailableModelsSnapshot.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveModels = resolve;
      }),
    );
    const store = createStore();
    store.dispatch(uiPrefsSlice.actions.defaultPiModelSet({ provider: "openai", id: "gpt-5" }));
    renderPiSessionPanel(store);
    fireEvent.click(screen.getByTitle("New Pi Harness Session"));
    await waitFor(() => expect(mockPiRpcGetAvailableModelsSnapshot).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: /^Close Pi \d+$/ }));
    await act(async () => resolveModels({ models: [{ provider: "openai", id: "gpt-5" }] }));
    expect(mockPiRpcSendRaw).not.toHaveBeenCalled();
    expect(store.getState().harness.piRpcSessionIds).toEqual([]);
    expect(openSessions().queryByRole("tab")).toBeNull();
  });

  it("does not publish late startup after the provider is disposed", async () => {
    let resolveStart!: (id: number) => void;
    mockPiRpcStartSession.mockReturnValueOnce(
      new Promise<number>((resolve) => {
        resolveStart = resolve;
      }),
    );
    const { store, unmount } = renderPiSessionPanel();
    fireEvent.click(screen.getByTitle("New Pi Harness Session"));
    unmount();
    await act(async () => resolveStart(7));
    expect(store.getState().harness.piRpcSessionIds).toEqual([]);
    expect(store.getState().harness.liveCockpitSessionId).toBeNull();
    expect(mockPiRpcSendRawAndWaitForResponsePayload).not.toHaveBeenCalled();
  });

  it("protects launch, draft switch, selected resume and close through the real lifecycle and store", async () => {
    mockPiRpcStartSession.mockResolvedValueOnce(7).mockResolvedValueOnce(8);
    const { store } = renderPiSessionPanel();
    fireEvent.click(screen.getByTitle("New Pi Harness Session"));
    const textarea = await waitForActivePiTextarea();
    const firstId = mockPiRpcStartSession.mock.calls[0][0];
    fireEvent.change(textarea, { target: { value: "preserved draft" } });
    fireEvent.click(screen.getByTitle("New Pi Session with Selected Resume"));
    await waitFor(() =>
      expect(mockPiRpcLoadSessionActivity).toHaveBeenCalledWith("/tmp/session.jsonl"),
    );
    await waitFor(() => expect(store.getState().harness.liveCockpitSessionId).toBe(8));
    const secondId = mockPiRpcStartSession.mock.calls[1][0];
    expect(store.getState().harness.piRpcSessionIdByCockpitId).toMatchObject({
      7: firstId,
      8: secondId,
    });
    expect(store.getState().tabs.activeTabId).toBe(LIVE_COCKPIT_TAB_ID);
    expect(getActivePiTextarea().value).toBe("");
    fireEvent.click(openSessions().getByRole("tab", { selected: false }));
    expect(getActivePiTextarea().value).toBe("preserved draft");
    expect(store.getState().harness.liveCockpitSessionId).toBe(7);
    const active = openSessions().getByRole("tab", { selected: true });
    fireEvent.click(active.querySelector("[role=button]")!);
    await waitFor(() => expect(mockPiRpcCloseSession).toHaveBeenCalledWith(firstId));
    expect(store.getState().harness.piRpcSessionIds).toEqual([8]);
    expect(store.getState().harness.liveCockpitSessionId).toBe(8);
    expect(store.getState().piRpc.sessions[firstId]).toBeUndefined();
    fireEvent.click(screen.getByRole("button", { name: /^Close Pi \d+$/ }));
    await waitFor(() => expect(mockPiRpcCloseSession).toHaveBeenCalledWith(secondId));
    expect(store.getState().harness.piRpcSessionIds).toEqual([]);
    expect(store.getState().harness.liveCockpitSessionId).toBeNull();
    expect(store.getState().piRpc.sessions).toEqual({});
    expect(openSessions().queryByRole("tab")).toBeNull();
  });

  it("shows a selected resumed session as idle while connected and awaiting input", async () => {
    const { store } = renderPiSessionPanel();
    fireEvent.click(screen.getByTitle("New Pi Session with Selected Resume"));
    await waitFor(() => expect(store.getState().harness.piRpcSessionIds).toEqual([7]));
    const sid = store.getState().harness.piRpcSessionIdByCockpitId[7];
    expect(store.getState().piRpc.sessions[sid].status).toBe("connected");
    expect(mockPiRpcSendInput).not.toHaveBeenCalled();
    const tab = openSessions().getByRole("tab", { selected: true });
    expect(tab.parentElement!.querySelector(".pi-session-tab-subtitle")).toHaveTextContent("idle");
    expect(tab).toHaveClass("pi-session-tab-status-idle");
    act(() => store.dispatch(piRpcSlice.actions.turnRunning(sid)));
    expect(tab.parentElement!.querySelector(".pi-session-tab-subtitle")).toHaveTextContent(
      "running",
    );
    act(() => store.dispatch(piRpcSlice.actions.turnIdle(sid)));
    expect(tab.parentElement!.querySelector(".pi-session-tab-subtitle")).toHaveTextContent("idle");
    act(() => store.dispatch(piRpcSlice.actions.sessionDisconnected(sid)));
    expect(tab.parentElement!.querySelector(".pi-session-tab-subtitle")).toHaveTextContent(
      "disconnected",
    );
    act(() =>
      store.dispatch(piRpcSlice.actions.sessionError({ sessionId: sid, message: "failure" })),
    );
    expect(tab.parentElement!.querySelector(".pi-session-tab-subtitle")).toHaveTextContent("error");
    act(() => store.dispatch(piRpcSlice.actions.sessionDisconnected(sid)));
    expect(tab.parentElement!.querySelector(".pi-session-tab-subtitle")).toHaveTextContent("error");
  });

  it("keeps a late startup rejection on its originating tab after switching sessions", async () => {
    let rejectStart!: (reason: unknown) => void;
    mockPiRpcStartSession.mockReturnValueOnce(
      new Promise<number>((_resolve, reject) => {
        rejectStart = reject;
      }),
    );
    const { store } = renderPiSessionPanel();
    fireEvent.click(screen.getByTitle("New Pi Session with Resume Picker"));
    const failedId = mockPiRpcStartSession.mock.calls[0][0];
    fireEvent.click(screen.getByTitle("New Pi Harness Session"));
    await waitFor(() => expect(store.getState().harness.piRpcSessionIds).toEqual([7]));
    const activeTab = openSessions().getByRole("tab", { selected: true });
    await act(async () => rejectStart("original startup failure"));
    expect(store.getState().piRpc.sessions[failedId].status).toBe("error");
    expect(store.getState().harness.liveCockpitSessionId).toBe(7);
    expect(activeTab.getAttribute("aria-selected")).toBe("true");
    expect(document.querySelector(".pi-session.active .pi-error-banner")).toBeNull();
    fireEvent.click(openSessions().getByRole("tab", { selected: false }));
    expect(document.querySelector(".pi-error-banner")?.textContent).toContain(
      "original startup failure",
    );
  });

  it("restores multiline layout through session and rail navigation without editing on return", async () => {
    mockPiRpcStartSession.mockResolvedValueOnce(7).mockResolvedValueOnce(8);
    const observers = installResizeObserverMock();
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.matches(".pi-panel") &&
        !this.closest(".pi-session-hidden-runtime-host, .pi-session.hidden")
        ? 240
        : 0;
    });
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return this instanceof HTMLTextAreaElement && this.value.includes("\n") ? 300 : 32;
    });
    renderPiSessionPanelWithDockToggle();
    fireEvent.click(screen.getByTitle("New Pi Harness Session"));
    const textarea = await waitForActivePiTextarea();
    const longDraft = "one\ntwo\nthree\nfour\nfive";
    fireEvent.change(textarea, { target: { value: longDraft } });
    expect(textarea.style.height).toBe("120px");
    fireEvent.click(screen.getByTitle("New Pi Harness Session"));
    await waitFor(() => expect(openSessions().getAllByRole("tab")).toHaveLength(2));
    await waitFor(() => expect(getActivePiTextarea().value).toBe(""));
    fireEvent.change(getActivePiTextarea(), { target: { value: "short" } });
    expect(getActivePiTextarea().style.height).toBe("32px");
    for (let i = 0; i < 2; i++) {
      fireEvent.click(openSessions().getAllByRole("tab")[0]);
      expect(getActivePiTextarea().value).toBe(longDraft);
      expect(getActivePiTextarea().style.height).toBe("120px");
      expect(getActivePiTextarea().style.overflowY).toBe("auto");
      fireEvent.click(screen.getByText("General rail"));
      await observers.triggerResize();
      fireEvent.click(screen.getByText("Session rail"));
      await observers.triggerResize();
      expect(getActivePiTextarea().value).toBe(longDraft);
      expect(getActivePiTextarea().style.height).toBe("120px");
      fireEvent.click(openSessions().getAllByRole("tab")[1]);
      expect(getActivePiTextarea().value).toBe("short");
      expect(getActivePiTextarea().style.height).toBe("32px");
    }
    fireEvent.click(getActiveSendButton());
    expect(getActivePiTextarea().value).toBe("");
    expect(getActivePiTextarea().style.height).toBe("32px");
  });

  it("preserves the active session input draft when Cockpit switches away from the Session rail", async () => {
    renderPiSessionPanelWithDockToggle();
    fireEvent.click(screen.getByTitle("New Pi Harness Session"));

    const textarea = await waitForActivePiTextarea();
    fireEvent.change(textarea, { target: { value: "draft copied from General context" } });

    fireEvent.click(screen.getByText("General rail"));
    expect(screen.getByText("General cockpit content")).toBeDefined();
    fireEvent.click(screen.getByText("Session rail"));

    await waitFor(() =>
      expect(getActivePiTextarea().value).toBe("draft copied from General context"),
    );
  });

  it("connects compose/send, transcript identity, questionnaire answers and draft switch/back", async () => {
    mockPiRpcStartSession.mockResolvedValueOnce(7).mockResolvedValueOnce(8);
    const { store } = renderPiSessionPanelWithDockToggle();
    fireEvent.click(screen.getByTitle("New Pi Harness Session"));
    const input = await waitForActivePiTextarea();
    const sessionId = mockPiRpcStartSession.mock.calls[0][0];
    fireEvent.change(input, { target: { value: "Describe the scope" } });
    fireEvent.click(getActiveSendButton());
    expect(mockPiRpcSendInput).toHaveBeenCalledWith(
      sessionId,
      "Describe the scope",
      undefined,
      true,
      expect.any(String),
    );
    expect(getActivePiTextarea()).toHaveValue("");
    act(() => {
      store.dispatch(
        piRpcSlice.actions.activityLoaded({
          sessionId,
          entries: [
            {
              type: "text",
              ts: 1,
              delta: `~~~json\n${JSON.stringify({
                type: "pivan-questionnaire",
                questions: [
                  { id: "scope", label: "Scope", prompt: "Choose scope", options: ["Minimal"] },
                ],
              })}\n~~~`,
            },
          ],
        }),
      );
      store.dispatch(piRpcSlice.actions.turnAborted(sessionId));
    });
    const identity = store.getState().piRpc.sessions[sessionId].activityLog[0];
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: vi.fn(() => "blob:clip"),
    });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
    fireEvent.change(getActivePiTextarea(), { target: { value: "Unrelated draft" } });
    fireEvent.paste(getActivePiTextarea(), {
      clipboardData: { files: [new File(["png"], "clip.png", { type: "image/png" })] },
    });
    await waitFor(() => expect(document.querySelector('img[src="blob:clip"]')).toBeTruthy());
    fireEvent.click(await screen.findByText("Minimal"));
    fireEvent.change(screen.getByLabelText("Additional comments (optional)"), {
      target: { value: "  Keep the contract\nNo backend changes  " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send answers to Pi" }));
    expect(mockPiRpcSendInput).toHaveBeenLastCalledWith(
      sessionId,
      "Questionnaire answers:\n- Scope (scope): user selected: Minimal\n\nAdditional comments:\nKeep the contract\nNo backend changes",
      [{ tempPath: "/tmp/clip.png", mimeType: "image/png" }],
      true,
      store.getState().piRpc.sessions[sessionId].pendingInputId,
    );
    expect(getActivePiTextarea()).toHaveValue("Unrelated draft");
    const lastEntry = store.getState().piRpc.sessions[sessionId].activityLog.at(-1);
    assert(lastEntry?.type === "user-input", "Expected the sent answer to be logged as user input");
    expect(lastEntry.imageCount).toBe(1);
    expect(store.getState().piRpc.sessions[sessionId].activityLog[0]).toEqual(identity);
    act(() => store.dispatch(piRpcSlice.actions.turnAborted(sessionId)));
    fireEvent.change(getActivePiTextarea(), { target: { value: "Retained follow-up" } });
    const firstState = store.getState().piRpc.sessions[sessionId];
    fireEvent.click(screen.getByTitle("New Pi Harness Session"));
    await waitFor(() => expect(openSessions().getAllByRole("tab")).toHaveLength(2));
    expect(getActivePiTextarea()).toHaveValue("");
    fireEvent.click(openSessions().getAllByRole("tab")[0]);
    expect(getActivePiTextarea()).toHaveValue("Retained follow-up");
    expect(store.getState().piRpc.sessions[sessionId]).toEqual(firstState);
  });

  function activePiPanel() {
    const panel = document.querySelector<HTMLElement>(".pi-session.active .pi-panel");
    assert(panel, "Expected the selected session panel");
    return within(panel);
  }

  it("retains comment-only questionnaire drafts across rails, isolates sessions, and clears on close", async () => {
    const { store } = renderPiSessionPanelWithDockToggle();
    const delta = `~~~json\n${JSON.stringify({ type: "pivan-questionnaire", questions: [{ id: "scope", label: "Scope", prompt: "Choose scope", options: ["Minimal"] }] })}\n~~~`;
    function register(sessionId: string, cockpitSessionId: number) {
      act(() => {
        store.dispatch(piRpcSlice.actions.sessionConnecting(sessionId));
        store.dispatch(piRpcSlice.actions.sessionConnected(sessionId));
        store.dispatch(
          piRpcSlice.actions.activityLoaded({
            sessionId,
            entries: [{ type: "text", delta, ts: 1 }],
          }),
        );
        store.dispatch(
          harnessSlice.actions.piRpcSessionRegistered({
            rpcSessionId: sessionId,
            cockpitSessionId,
            label: sessionId,
          }),
        );
        store.dispatch(harnessSlice.actions.liveSessionChanged(cockpitSessionId));
      });
    }
    register("comment-session-one", 41);
    const comment = await activePiPanel().findByLabelText("Additional comments (optional)");
    fireEvent.change(comment, { target: { value: "Only commentary\nNo answers yet" } });
    expect(screen.getByRole("button", { name: "Send answers to Pi" })).toBeDisabled();
    fireEvent.click(screen.getByText("General rail"));
    fireEvent.click(screen.getByText("Session rail"));
    expect(await activePiPanel().findByLabelText("Additional comments (optional)")).toHaveValue(
      "Only commentary\nNo answers yet",
    );
    register("comment-session-two", 42);
    fireEvent.click(await openSessions().findByRole("tab", { name: /comment-session-two/ }));
    expect(activePiPanel().getByLabelText("Additional comments (optional)")).toHaveValue("");
    fireEvent.change(activePiPanel().getByLabelText("Additional comments (optional)"), {
      target: { value: "Second session context" },
    });
    fireEvent.click(openSessions().getByRole("tab", { name: /comment-session-one/ }));
    expect(activePiPanel().getByLabelText("Additional comments (optional)")).toHaveValue(
      "Only commentary\nNo answers yet",
    );
    fireEvent.click(screen.getByRole("button", { name: "Close comment-session-one" }));
    await waitFor(() => expect(mockPiRpcCloseSession).toHaveBeenCalledWith("comment-session-one"));
    expect(activePiPanel().getByLabelText("Additional comments (optional)")).toHaveValue(
      "Second session context",
    );
    register("comment-session-one", 41);
    fireEvent.click(await openSessions().findByRole("tab", { name: /comment-session-one/ }));
    expect(activePiPanel().getByLabelText("Additional comments (optional)")).toHaveValue("");
    fireEvent.click(openSessions().getByRole("tab", { name: /comment-session-two/ }));
    fireEvent.change(activePiPanel().getByLabelText("Additional comments (optional)"), {
      target: { value: "" },
    });
    expect(activePiPanel().getByLabelText("Additional comments (optional)")).toHaveValue("");
  });

  it("retains selections-only multi-select drafts across rails, isolates sessions and sends one message", async () => {
    const { store } = renderPiSessionPanelWithDockToggle();
    const delta = `~~~json\n${JSON.stringify({
      type: "pivan-questionnaire",
      questions: [
        {
          id: "improvements",
          label: "Improvements",
          prompt: "Which improvements?",
          multiSelect: true,
          options: [
            { value: "axes", label: "Readable axes" },
            { value: "hover", label: "Hover read-out" },
          ],
        },
      ],
    })}\n~~~`;
    function register(sessionId: string, cockpitSessionId: number) {
      act(() => {
        store.dispatch(piRpcSlice.actions.sessionConnecting(sessionId));
        store.dispatch(piRpcSlice.actions.sessionConnected(sessionId));
        store.dispatch(
          piRpcSlice.actions.activityLoaded({
            sessionId,
            entries: [{ type: "text", delta, ts: 1 }],
          }),
        );
        store.dispatch(
          harnessSlice.actions.piRpcSessionRegistered({
            rpcSessionId: sessionId,
            cockpitSessionId,
            label: sessionId,
          }),
        );
        store.dispatch(harnessSlice.actions.liveSessionChanged(cockpitSessionId));
      });
    }
    register("multi-session-one", 51);
    fireEvent.click(await activePiPanel().findByLabelText(/Readable axes/));
    fireEvent.click(activePiPanel().getByLabelText(/Hover read-out/));
    fireEvent.click(screen.getByText("General rail"));
    fireEvent.click(screen.getByText("Session rail"));
    expect(await activePiPanel().findByLabelText(/Readable axes/)).toBeChecked();
    expect(activePiPanel().getByLabelText(/Hover read-out/)).toBeChecked();
    register("multi-session-two", 52);
    fireEvent.click(await openSessions().findByRole("tab", { name: /multi-session-two/ }));
    expect(activePiPanel().getByLabelText(/Readable axes/)).not.toBeChecked();
    fireEvent.click(openSessions().getByRole("tab", { name: /multi-session-one/ }));
    expect(activePiPanel().getByLabelText(/Readable axes/)).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Send answers to Pi" }));
    expect(mockPiRpcSendInput).toHaveBeenCalledTimes(1);
    expect(mockPiRpcSendInput).toHaveBeenLastCalledWith(
      "multi-session-one",
      "Questionnaire answers:\n- Improvements (improvements):\n  - user selected: Readable axes [axes]\n  - user selected: Hover read-out [hover]",
      undefined,
      true,
      expect.any(String),
    );
    fireEvent.click(screen.getByRole("button", { name: "Close multi-session-one" }));
    await waitFor(() => expect(mockPiRpcCloseSession).toHaveBeenCalledWith("multi-session-one"));
    register("multi-session-one", 51);
    fireEvent.click(await openSessions().findByRole("tab", { name: /multi-session-one/ }));
    expect(activePiPanel().getByLabelText(/Readable axes/)).not.toBeChecked();
  });

  it("keeps only the last-viewed feed warm and removes it when displaced or closed", async () => {
    mockPiRpcStartSession
      .mockResolvedValueOnce(7)
      .mockResolvedValueOnce(8)
      .mockResolvedValueOnce(9);
    renderPiSessionPanelWithDockToggle();
    const activeFeed = () => document.querySelector(".pi-session.active .pi-activity-feed");
    const open = async (count: number) => {
      fireEvent.click(screen.getByTitle("New Pi Harness Session"));
      await waitFor(() => expect(openSessions().getAllByRole("tab")).toHaveLength(count));
    };
    await open(1);
    const firstFeed = activeFeed();
    expect(firstFeed).toBeVisible();
    await open(2);
    expect(firstFeed).toBeInTheDocument();
    expect(firstFeed).not.toBeVisible();

    fireEvent.click(openSessions().getAllByRole("tab")[0]);
    expect(activeFeed()).toBe(firstFeed);
    fireEvent.click(openSessions().getAllByRole("tab")[1]);
    const secondFeed = activeFeed();
    await open(3);
    expect(firstFeed).not.toBeInTheDocument();
    expect(secondFeed).toBeInTheDocument();
    expect(secondFeed).not.toBeVisible();
    expect(document.querySelectorAll(".pi-activity-feed")).toHaveLength(2);
    expect(document.querySelectorAll(".pi-panel-inactive")).toHaveLength(2);

    const secondTab = openSessions().getAllByRole("tab")[1];
    fireEvent.click(within(secondTab).getByRole("button", { name: /Close/ }));
    expect(secondFeed).not.toBeInTheDocument();
    expect(document.querySelectorAll(".pi-activity-feed")).toHaveLength(1);
  });

  it("restores independent draft selection ranges across session switches", async () => {
    mockPiRpcStartSession.mockResolvedValueOnce(7).mockResolvedValueOnce(8);
    renderPiSessionPanelWithDockToggle();
    fireEvent.click(screen.getByTitle("New Pi Harness Session"));
    const first = await waitForActivePiTextarea();
    fireEvent.change(first, { target: { value: "first 😀\nmessage" } });
    first.focus();
    first.setSelectionRange(2, 8, "backward");
    fireEvent.select(first);

    fireEvent.click(screen.getByTitle("New Pi Harness Session"));
    await waitFor(() => expect(openSessions().getAllByRole("tab")).toHaveLength(2));
    const second = getActivePiTextarea();
    fireEvent.change(second, { target: { value: "second message" } });
    second.focus();
    second.setSelectionRange(3, 3);
    fireEvent.select(second);

    fireEvent.click(openSessions().getAllByRole("tab")[0]);
    expect(getActivePiTextarea().value).toBe("first 😀\nmessage");
    expect([
      getActivePiTextarea().selectionStart,
      getActivePiTextarea().selectionEnd,
      getActivePiTextarea().selectionDirection,
    ]).toEqual([2, 8, "backward"]);
    fireEvent.click(openSessions().getAllByRole("tab")[1]);
    expect([getActivePiTextarea().selectionStart, getActivePiTextarea().selectionEnd]).toEqual([
      3, 3,
    ]);
  });

  it("keeps drafts isolated by Pi session and clears them on send and close", async () => {
    mockPiRpcStartSession
      .mockResolvedValueOnce(7)
      .mockResolvedValueOnce(8)
      .mockResolvedValueOnce(9);
    renderPiSessionPanelWithDockToggle();

    fireEvent.click(screen.getByTitle("New Pi Harness Session"));
    const firstDraft = await waitForActivePiTextarea();
    fireEvent.change(firstDraft, { target: { value: "session one draft" } });

    fireEvent.click(screen.getByTitle("New Pi Harness Session"));
    await waitFor(() => expect(openSessions().getAllByRole("tab")).toHaveLength(2));
    await waitFor(() => expect(getActivePiTextarea().value).toBe(""));
    fireEvent.change(getActivePiTextarea(), {
      target: { value: "send and clear me" },
    });
    fireEvent.click(getActiveSendButton());
    expect(getActivePiTextarea().value).toBe("");

    const firstTab = openSessions().getAllByRole("tab")[0];
    fireEvent.click(firstTab);
    expect(getActivePiTextarea().value).toBe("session one draft");
    const closeFirstTab = firstTab.querySelector(".pi-session-close-button");
    if (!(closeFirstTab instanceof HTMLElement)) throw new Error("Close control not found");
    fireEvent.click(closeFirstTab);
    await waitFor(() => expect(openSessions().getAllByRole("tab")).toHaveLength(1));

    fireEvent.click(screen.getByTitle("New Pi Harness Session"));
    await waitFor(() => expect(openSessions().getAllByRole("tab")).toHaveLength(2));
    await waitFor(() => expect(getActivePiTextarea().value).toBe(""));
  });

  it("applies the saved default model to a new manual Pi session", async () => {
    mockPiRpcGetAvailableModelsSnapshot.mockResolvedValueOnce({
      models: [{ provider: "openai", id: "gpt-5" }],
    });
    const store = createStore({
      uiPrefs: {
        sidebarView: "tasks",
        sidebarWidth: 280,
        hideDone: false,
        activeCockpitRailPanel: "session",
        notifications: [],
        workspaceError: null,
        sidebarHidden: false,
        defaultPiModel: { provider: "openai", id: "gpt-5" },
        defaultPiThinkingLevel: null,
        cockpitVisible: false,
        recentsPickerVisible: false,
      },
    });
    renderPiSessionPanel(store);

    fireEvent.click(screen.getByTitle("New Pi Harness Session"));

    await waitFor(() =>
      expect(mockPiRpcSendRaw).toHaveBeenCalledWith(
        expect.stringMatching(/^pi-session-/),
        JSON.stringify({ type: "set_model", provider: "openai", modelId: "gpt-5" }),
      ),
    );
    expect(store.getState().uiPrefs.workspaceError).toBeNull();
  });

  it("applies overrides and session name before sending a supplied initial prompt", async () => {
    renderPiSessionPanel();

    fireEvent.click(screen.getByTitle("New Pi Session with Initial Prompt"));

    await waitFor(() =>
      expect(mockPiRpcSendInput).toHaveBeenCalledWith(
        expect.stringMatching(/^pi-session-/),
        "Repair harness sync drift",
      ),
    );
    const sessionId = mockPiRpcSendInput.mock.calls[0][0];
    expect(mockPiRpcSendRawAndWaitForResponsePayload).toHaveBeenCalledWith(
      sessionId,
      JSON.stringify({ type: "set_session_name", name: "Harness sync repair" }),
      ["set_session_name"],
    );
    expect(mockPiRpcSendRaw).toHaveBeenCalledWith(
      sessionId,
      JSON.stringify({ type: "set_model", provider: "openai", modelId: "gpt-5" }),
    );
    const modelCall = mockPiRpcSendRaw.mock.calls.findIndex(
      ([sid, payload]) =>
        sid === sessionId &&
        payload === JSON.stringify({ type: "set_model", provider: "openai", modelId: "gpt-5" }),
    );
    expect(mockPiRpcSendRawAndWaitForResponsePayload.mock.invocationCallOrder[0]).toBeLessThan(
      mockPiRpcSendInput.mock.invocationCallOrder[0],
    );
    expect(mockPiRpcSendRaw.mock.invocationCallOrder[modelCall]).toBeLessThan(
      mockPiRpcSendInput.mock.invocationCallOrder[0],
    );
    expect(openSessions().getByRole("tab", { name: /Harness sync repair/ })).toBeDefined();
  });

  it("ignores stale overrides before opening the existing Resume picker", async () => {
    renderPiSessionPanel();

    fireEvent.click(screen.getByTitle("New Pi Session with Resume Picker"));

    await waitFor(() =>
      expect(mockPiRpcSendRaw).toHaveBeenCalledWith(
        expect.stringMatching(/^pi-session-/),
        JSON.stringify({ type: "list_sessions" }),
      ),
    );
    const resumeCall = mockPiRpcSendRaw.mock.calls.findIndex(
      ([, payload]) => payload === JSON.stringify({ type: "list_sessions" }),
    );
    const sessionId = mockPiRpcSendRaw.mock.calls[resumeCall][0];
    expect(
      mockPiRpcSendRaw.mock.calls.filter(
        ([sid, payload]) =>
          sid === sessionId &&
          ["set_model", "set_thinking_level"].includes(JSON.parse(payload).type),
      ),
    ).toEqual([]);
    expect(mockPiRpcSendInput).not.toHaveBeenCalled();
    expect(screen.getByTitle(/^Pi Harness · Pi \d+$/)).toBeDefined();
  });

  it("starts in the exact saved file, retains B/high and ignores obsolete Resume overrides", async () => {
    renderPiSessionPanel();

    fireEvent.click(screen.getByTitle("New Pi Session with Selected Resume"));

    await waitFor(() =>
      expect(mockPiRpcSendRaw).toHaveBeenCalledWith(
        expect.stringMatching(/^pi-session-/),
        JSON.stringify({ type: "get_messages" }),
      ),
    );
    expect(mockPiRpcLoadSessionActivity).toHaveBeenCalledWith("/tmp/session.jsonl");
    expect(mockPiRpcStartSession).toHaveBeenCalledWith(
      expect.stringMatching(/^pi-session-/),
      undefined,
      expect.objectContaining({ sessionPath: "/tmp/session.jsonl" }),
    );
    expect(
      mockPiRpcSendRaw.mock.calls.some(
        ([, payload]) => JSON.parse(payload).type === "resume_session",
      ),
    ).toBe(false);

    const resumeCall = mockPiRpcSendRaw.mock.calls.findIndex(
      ([, payload]) => payload === JSON.stringify({ type: "get_messages" }),
    );
    const sessionId = mockPiRpcSendRaw.mock.calls[resumeCall][0];
    expect(
      mockPiRpcSendRawAndWaitForResponsePayload.mock.calls.filter(
        ([sid, payload]) =>
          sid === sessionId &&
          ["set_model", "set_thinking_level"].includes(JSON.parse(payload).type),
      ),
    ).toEqual([]);
    expect(mockPiRpcLoadSessionActivity.mock.invocationCallOrder[0]).toBeLessThan(
      mockPiRpcStartSession.mock.invocationCallOrder[0],
    );
    expect(
      mockPiRpcSendRawAndWaitForResponsePayload.mock.calls.some(
        ([sid, payload]) => sid === sessionId && JSON.parse(payload).type === "get_state",
      ),
    ).toBe(true);
    expect(
      mockPiRpcSendRaw.mock.calls.some(([, json]) => JSON.parse(json).type === "list_sessions"),
    ).toBe(false);
    expect(mockPiRpcSendInput).not.toHaveBeenCalled();
  });

  it("keeps Resume input blocked until authoritative preferences finish, even after native connected", async () => {
    let release!: (value: PiRpcResponsePayload) => void;
    const waiting = new Promise<PiRpcResponsePayload>((resolve) => {
      release = resolve;
    });
    mockPiRpcSendRawAndWaitForResponsePayload.mockImplementationOnce(() => waiting);
    const { store } = renderPiSessionPanel();
    fireEvent.click(screen.getByTitle("New Pi Session with Selected Resume"));
    await waitFor(() => expect(mockPiRpcStartSession).toHaveBeenCalled());
    const sid = mockPiRpcStartSession.mock.calls[0][0];
    act(() => store.dispatch(piRpcSlice.actions.sessionConnected(sid)));
    const input = await waitForActivePiTextarea();
    expect(input.disabled).toBe(true);
    fireEvent.change(input, { target: { value: "must not send" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(mockPiRpcSendInput).not.toHaveBeenCalled();
    await act(async () =>
      release({
        sessionId: sid,
        command: "get_state",
        success: true,
        data: {
          model: { provider: "fixture", id: "saved-B" },
          thinkingLevel: "high",
        },
      }),
    );
    await waitFor(() =>
      expect(store.getState().piRpc.sessions[sid].isRestoringSession).toBe(false),
    );
    expect(mockPiRpcSendInput).not.toHaveBeenCalled();
  });

  it("preserves a genuine Resume state failure without registration, continuation or automatic cleanup", async () => {
    mockPiRpcSendRawAndWaitForResponsePayload.mockImplementationOnce(async (sessionId) => ({
      sessionId,
      command: "get_state",
      data: null,
      success: false,
      error: "transport admission failed",
    }));
    const { store } = renderPiSessionPanel();
    fireEvent.click(screen.getByTitle("New Pi Session with Selected Resume"));
    await waitFor(() => expect(mockPiRpcStartSession).toHaveBeenCalled());
    const sid = mockPiRpcStartSession.mock.calls[0][0];
    await waitFor(() =>
      expect(store.getState().piRpc.sessions[sid].error).toContain("transport admission failed"),
    );
    expect(store.getState().harness.piRpcSessionIds).toEqual([]);
    expect(mockPiRpcSendInput).not.toHaveBeenCalled();
    expect(mockPiRpcCloseSession).not.toHaveBeenCalled();
  });

  it.each(["Saved investigation", "", "unavailable"])(
    "preserves selected resume identity and projects confirmed state: %s",
    async (scenario) => {
      let savedName =
        scenario === "failed" || scenario === "unavailable" ? "Private saved name" : scenario;
      const writes: string[] = [];
      const settersById = new Map<string, Parameters<typeof usePiRpcEvents>[3]>();
      const readyById = new Map<string, Parameters<typeof usePiRpcEvents>[5]>();
      mockUsePiRpcEvents.mockImplementation((...args) => {
        settersById.set(args[0], args[3]);
        readyById.set(args[0], args[5]);
      });
      const rpc: typeof PiRpc.piRpcSendRawAndWaitForResponsePayload = async (sessionId, json) => {
        const command = JSON.parse(json);
        if (command.type === "set_session_name") {
          writes.push(command.name);
          savedName = command.name;
        }
        const response = {
          sessionId,
          command: command.type,
          success: scenario !== "failed",
          data:
            command.type === "get_available_thinking_levels"
              ? { levels: ["high"] }
              : {
                  sessionName: savedName,
                  sessionFile: "/tmp/session.jsonl",
                  model: { provider: "fixture", id: "saved-B" },
                  thinkingLevel: "high",
                },
        };
        if (command.type === "get_state" && scenario !== "unavailable") {
          handlePiRpcResponse({
            payload: response,
            sessionId,
            facts: createSessionFacts(vi.fn()),
            present: (event) => {
              if (event.kind !== "confirmedSessionName") return;
              const setters = settersById.get(sessionId);
              if (!setters) throw new Error(`Missing event setters for ${sessionId}`);
              setters.setConfirmedSessionName(event.value);
            },
            effects: { refreshSnapshot: vi.fn(), refreshCommands: vi.fn() },
          });
        }
        return response;
      };
      mockPiRpcSendRaw.mockImplementation(async (sessionId, json) => {
        await rpc(sessionId, json, []);
      });
      mockPiRpcSendRawAndWaitForResponsePayload.mockImplementation(rpc);
      const { store } = renderPiSessionPanel();

      for (let attempt = 0; attempt < 2; attempt++) {
        fireEvent.click(screen.getByTitle("New Pi Session with Selected Resume"));
        await waitFor(() => expect(store.getState().harness.piRpcSessionIds).toEqual([7]));
        const sid = store.getState().harness.piRpcSessionIdByCockpitId[7];
        await waitFor(() => expect(readyById.has(sid)).toBe(true));
        const writesBeforeState = [...writes];
        expect(writesBeforeState).toEqual(scenario !== "" ? [] : [savedName]);
        await act(async () => readyById.get(sid)?.());
        await waitFor(() =>
          expect(mockPiRpcSendRaw).toHaveBeenCalledWith(
            sid,
            JSON.stringify({ type: "get_messages" }),
          ),
        );
        if (scenario === "Saved investigation" || scenario === "") {
          await waitFor(() =>
            expect(store.getState().harness.piRpcSessionLabelByCockpitId[7]).toBe(savedName),
          );
          expect(openSessions().getByRole("tab", { name: new RegExp(savedName) })).toBeDefined();
          expect(savedName).toMatch(scenario === "" ? /^Pi \d+$/ : /^Saved investigation$/);
          expect(writes).toEqual(scenario === "" ? [savedName] : []);
        } else {
          expect(writes).toEqual([]);
          expect(savedName).toBe("Private saved name");
          expect(store.getState().harness.piRpcSessionLabelByCockpitId[7]).toMatch(/^Pi \d+$/);
        }
        fireEvent.click(screen.getByTitle(/^Close /));
        await waitFor(() => expect(store.getState().harness.piRpcSessionIds).toEqual([]));
      }
    },
  );

  it.each(["Epic assistant · E0007 · garmin", "Epic assistant E0007 garmin"])(
    "groups selected Resume from its saved identity before delayed name confirmation: %s",
    async (savedName: string) => {
      const store = createStore({
        workspace: {
          summary: {
            root: "/ws",
            epics: [
              { id: "E0005", tasks: [] },
              { id: "E0007", tasks: [] },
            ],
            repos: [],
          },
        },
        selection: { epicId: "E0005", taskPath: null, browsedPath: null },
      });
      renderPiSessionPanel(store, savedName);
      fireEvent.click(screen.getByTitle("New Pi Session with Selected Resume"));
      await waitFor(() => expect(store.getState().harness.piRpcSessionIds).toEqual([7]));
      expect(screen.getAllByRole("heading").map((node) => node.textContent)).toContain("E0007");
      expect(screen.queryByRole("heading", { name: "Other" })).toBeNull();
      expect(screen.queryByRole("heading", { name: "E0005" })).toBeNull();
      expect(mockPiRpcStartSession).toHaveBeenCalledWith(expect.any(String), undefined, {
        sessionContext: null,
        sessionPath: "/tmp/session.jsonl",
        displayType: "epic",
      });
      expect(mockPiRpcSendInput).not.toHaveBeenCalled();
      expect(
        mockPiRpcSendRawAndWaitForResponsePayload.mock.calls.some(
          ([, json]) => JSON.parse(json).type === "set_session_name",
        ),
      ).toBe(false);
      expect(store.getState().sessions.byId[7]?.taskPath ?? null).toBeNull();
    },
  );

  it("restores a renamed exact history's saved epic without assigning a task or renaming", async () => {
    const store = createStore({
      workspace: {
        summary: {
          root: "/ws",
          epics: [
            { id: "E0005", tasks: [] },
            { id: "E0007", tasks: [] },
          ],
          repos: [],
        },
      },
      selection: { epicId: "E0005", taskPath: null, browsedPath: null },
    });
    mockPiRpcLoadSessionActivity.mockResolvedValue({
      entries: [],
      sessionPath: "/tmp/session.jsonl",
      savedEpicGrouping: { workspaceRoot: "/ws", epicId: "E0007" },
    });
    renderPiSessionPanel(store, "CI widget");
    fireEvent.click(screen.getByTitle("New Pi Session with Selected Resume"));
    await waitFor(() => expect(store.getState().harness.piRpcSessionIds).toEqual([7]));
    expect(screen.getByRole("heading", { name: "E0007" })).toBeDefined();
    expect(screen.queryByRole("heading", { name: "Other" })).toBeNull();
    expect(store.getState().sessions.byId[7]?.taskPath ?? null).toBeNull();
    expect(mockPiRpcSendInput).not.toHaveBeenCalled();
    expect(
      mockPiRpcSendRawAndWaitForResponsePayload.mock.calls.some(
        ([, json]) => JSON.parse(json).type === "set_session_name",
      ),
    ).toBe(false);
  });

  it.each([
    ["epic", "KPI assistant planner", true],
    ["creator", "Renamed creator", true],
    ["task", "Renamed task", false],
    ["other", "Renamed ordinary", false],
    ["other", "Epic assistant · E0007 · misleading cosmetic name", false],
  ] as const)(
    "restores saved %s display rank for %s without authority",
    async (displayType, savedName, beforePeer) => {
      const taskPath = "/ws/epics/E0007-seven/T0321-worker";
      const store = createStore({
        workspace: {
          summary: {
            root: "/ws",
            epics: [
              { id: "E0005", tasks: [] },
              { id: "E0007", tasks: [{ id: "T0321", path: taskPath }] },
            ],
            repos: [],
          },
        },
        selection: { epicId: "E0005", taskPath: null, browsedPath: null },
      });
      store.dispatch(
        harnessSlice.actions.piRpcSessionRegistered({
          cockpitSessionId: 8,
          rpcSessionId: "kanban-task-peer",
          label: "Task peer",
          context: {
            taskPath,
            taskId: "T0321",
            taskSlug: "worker",
            epicId: "E0007",
            runId: "workflow-test-peer",
          },
        }),
      );
      mockPiRpcLoadSessionActivity.mockResolvedValue({
        entries: [],
        sessionPath: "/tmp/session.jsonl",
        savedEpicGrouping: { workspaceRoot: "/ws", epicId: "E0007", displayType },
      });
      renderPiSessionPanel(store, savedName, savedName);
      fireEvent.click(screen.getByTitle("New Pi Session with Selected Resume"));
      await waitFor(() => expect(store.getState().harness.piRpcSessionIds).toContain(7));
      const rows = openSessions().getAllByRole("tab");
      const labels = rows.map((node) => node.textContent);
      const resumed = rows.find((node) => node.textContent?.includes(savedName))!;
      expect(resumed).toBeDefined();
      const bottom = resumed.parentElement!.querySelector(".pi-session-tab-subtitle");
      expect(bottom?.querySelector(".pi-session-tab-type-icon")).not.toBeNull();
      expect(bottom?.firstElementChild).toHaveClass("pi-session-tab-type-icon");
      expect(labels.some((label) => label?.includes("Task peer"))).toBe(true);
      expect(
        labels.findIndex((label) => label?.includes(savedName)) <
          labels.findIndex((label) => label?.includes("Task peer")),
      ).toBe(beforePeer);
      expect(mockPiRpcStartSession).toHaveBeenCalledWith(expect.any(String), undefined, {
        sessionContext: null,
        sessionPath: "/tmp/session.jsonl",
      });
      expect(store.getState().sessions.byId[7]?.taskPath ?? null).toBeNull();
      expect(mockPiRpcSendInput).not.toHaveBeenCalled();
      expect(
        mockPiRpcSendRawAndWaitForResponsePayload.mock.calls.some(
          ([, json]) => JSON.parse(json).type === "set_session_name",
        ),
      ).toBe(false);
    },
  );

  it("renders the first cold Resume picker only after its response listener is ready", async () => {
    let signalResponseReady: (() => void) | undefined;
    let deliverSessionList: (() => void) | undefined;
    mockUsePiRpcEvents.mockImplementation((...args: unknown[]) => {
      const setters = args[3] as {
        setResumeSessions: (
          sessions: Array<{ id: string; path: string; label: string; timestamp: string }>,
        ) => void;
      };
      signalResponseReady = args[5] as (() => void) | undefined;
      deliverSessionList = () =>
        setters.setResumeSessions([
          {
            id: "cold-session",
            path: "/tmp/cold-session.jsonl",
            label: "Cold resumable session",
            timestamp: "2026-07-15T07:00:00Z",
          },
        ]);
    });
    mockPiRpcSendRaw.mockImplementation(async (_sessionId: string, json: string) => {
      if (JSON.parse(json).type === "list_sessions") deliverSessionList?.();
    });

    renderPiSessionPanel();
    fireEvent.click(screen.getByTitle("New Pi Session with Resume Picker"));

    await waitFor(() => expect(signalResponseReady).toBeTypeOf("function"));
    expect(
      mockPiRpcSendRaw.mock.calls.some(([, json]) => JSON.parse(json).type === "list_sessions"),
    ).toBe(false);

    await act(async () => signalResponseReady?.());

    await waitFor(() => expect(screen.getByText("Resume Session")).toBeDefined());
    expect(screen.getByText("Cold resumable session")).toBeDefined();
    expect(
      mockPiRpcSendRaw.mock.calls.filter(([, json]) => JSON.parse(json).type === "list_sessions"),
    ).toHaveLength(1);
  });

  it("keeps concurrent warm Resume responses session-scoped and exactly once", async () => {
    mockPiRpcStartSession.mockResolvedValueOnce(7).mockResolvedValueOnce(8);
    const readyBySessionId = new Map<string, () => void>();
    const deliverBySessionId = new Map<string, (label: string) => void>();
    mockUsePiRpcEvents.mockImplementation((...args: unknown[]) => {
      const sessionId = args[0] as string;
      const setters = args[3] as {
        setResumeSessions: (
          sessions: Array<{ id: string; path: string; label: string; timestamp: string }>,
        ) => void;
      };
      const onReady = args[5] as (() => void) | undefined;
      if (onReady) readyBySessionId.set(sessionId, onReady);
      deliverBySessionId.set(sessionId, (label) =>
        setters.setResumeSessions([
          {
            id: `${sessionId}-resume`,
            path: `/tmp/${sessionId}.jsonl`,
            label,
            timestamp: "2026-07-15T07:00:00Z",
          },
        ]),
      );
    });
    mockPiRpcSendRaw.mockImplementation(async (sessionId: string, json: string) => {
      if (JSON.parse(json).type !== "list_sessions") return;
      deliverBySessionId.get(sessionId)?.(`Resume for ${sessionId}`);
    });

    renderPiSessionPanel();
    fireEvent.click(screen.getByTitle("New Pi Session with Resume Picker"));
    await waitFor(() => expect(readyBySessionId.size).toBe(1));
    const firstSessionId = [...readyBySessionId.keys()][0];
    await act(async () => readyBySessionId.get(firstSessionId)?.());
    await waitFor(() => expect(screen.getByText(`Resume for ${firstSessionId}`)).toBeDefined());

    fireEvent.click(screen.getByTitle("New Pi Session with Resume Picker"));
    await waitFor(() => expect(readyBySessionId.size).toBe(2));
    const secondSessionId = [...readyBySessionId.keys()].find((id) => id !== firstSessionId);
    expect(secondSessionId).toBeDefined();
    await act(async () => readyBySessionId.get(secondSessionId!)?.());
    await waitFor(() => expect(screen.getByText(`Resume for ${secondSessionId}`)).toBeDefined());
    expect(screen.queryByText(`Resume for ${firstSessionId}`)).toBeNull();

    fireEvent.click(openSessions().getAllByRole("tab")[0]);
    await waitFor(() => expect(screen.getByText(`Resume for ${firstSessionId}`)).toBeDefined());
    expect(screen.queryByText(`Resume for ${secondSessionId}`)).toBeNull();

    const listCalls = mockPiRpcSendRaw.mock.calls.filter(
      ([, json]) => JSON.parse(json).type === "list_sessions",
    );
    expect(listCalls).toHaveLength(2);
    expect(listCalls.map(([sessionId]) => sessionId).sort()).toEqual(
      [firstSessionId, secondSessionId].sort(),
    );
  });

  it("cancels a cold Resume request when its Pi session closes before readiness", async () => {
    let signalResponseReady: (() => void) | undefined;
    mockUsePiRpcEvents.mockImplementation((...args: unknown[]) => {
      signalResponseReady = args[5] as (() => void) | undefined;
    });

    renderPiSessionPanel();
    fireEvent.click(screen.getByTitle("New Pi Session with Resume Picker"));
    await waitFor(() => expect(signalResponseReady).toBeTypeOf("function"));

    const closeButton = screen.getByRole("button", { name: /^Close Pi \d+$/ });
    fireEvent.click(closeButton);
    await waitFor(() => expect(mockPiRpcCloseSession).toHaveBeenCalledTimes(1));
    await act(async () => signalResponseReady?.());

    expect(
      mockPiRpcSendRaw.mock.calls.some(([, json]) => JSON.parse(json).type === "list_sessions"),
    ).toBe(false);
  });

  it("applies the saved default thinking level to a new manual Pi session", async () => {
    const store = createStore({
      uiPrefs: {
        sidebarView: "tasks",
        sidebarWidth: 280,
        hideDone: false,
        activeCockpitRailPanel: "session",
        notifications: [],
        workspaceError: null,
        sidebarHidden: false,
        defaultPiModel: null,
        defaultPiThinkingLevel: "high",
        cockpitVisible: false,
        recentsPickerVisible: false,
      },
    });
    renderPiSessionPanel(store);

    fireEvent.click(screen.getByTitle("New Pi Harness Session"));

    await waitFor(() =>
      expect(mockPiRpcSendRaw).toHaveBeenCalledWith(
        expect.stringMatching(/^pi-session-/),
        JSON.stringify({ type: "set_thinking_level", level: "high" }),
      ),
    );
    expect(store.getState().uiPrefs.workspaceError).toBeNull();
  });

  it("shows externally registered Kanban Pi RPC sessions with task-based tab labels", async () => {
    const { store } = renderPiSessionPanel();

    store.dispatch(
      harnessSlice.actions.piRpcSessionRegistered({
        cockpitSessionId: 11,
        rpcSessionId: "kanban-task-workflow-20260607-120004",
        label: "T0183 kanban-pi-session-tab-task-naming",
      }),
    );
    store.dispatch(
      harnessSlice.actions.piRpcSessionRegistered({
        cockpitSessionId: 12,
        rpcSessionId: "kanban-task-workflow-20260607-120005",
        label: "T0184 another-kanban-task",
      }),
    );
    store.dispatch(harnessSlice.actions.liveSessionChanged(11));

    await waitFor(() =>
      expect(
        openSessions().getByRole("tab", { name: /T0183 kanban-pi-session-tab-task-naming/ }),
      ).toBeDefined(),
    );
    expect(openSessions().getByRole("tab", { name: /T0184 another-kanban-task/ })).toBeDefined();
    expect(screen.queryByText("No AI session open")).toBeNull();
    expect(
      openSessions()
        .getByRole("tab", { name: /T0183 kanban-pi-session-tab-task-naming/ })
        .getAttribute("aria-selected"),
    ).toBe("true");
    expect(mockPiRpcStartSession).not.toHaveBeenCalled();
  });

  it("places a newly opened manual session after semantic creator/task roles without changing selection", async () => {
    mockPiRpcStartSession.mockResolvedValueOnce(13);
    const { store } = renderPiSessionPanel();

    store.dispatch(
      harnessSlice.actions.piRpcSessionRegistered({
        cockpitSessionId: 11,
        rpcSessionId: "kanban-task-workflow-20260607-120004",
        label: "T0183 kanban-pi-session-tab-task-naming",
      }),
    );
    store.dispatch(
      harnessSlice.actions.piRpcSessionRegistered({
        cockpitSessionId: 12,
        rpcSessionId: "guided-create-task-20260620-224042Z",
        label: "Create task · sidebar-pi-sessions-open-cockpit-session · E0007",
      }),
    );
    store.dispatch(harnessSlice.actions.liveSessionChanged(11));

    fireEvent.click(screen.getByTitle("New Pi Harness Session"));

    await waitFor(() => expect(openSessions().getAllByRole("tab")).toHaveLength(3));
    await waitFor(() => expect(store.getState().harness.piRpcSessionIds).toEqual([11, 12, 13]));

    const tabs = openSessions().getAllByRole("tab");
    const titles = tabs.map((tab) => tab.getAttribute("title"));
    expect(titles.slice(0, 2)).toEqual([
      "Pi Harness · Create task · sidebar-pi-sessions-open-cockpit-session · E0007",
      "Pi Harness · T0183 kanban-pi-session-tab-task-naming",
    ]);
    expect(titles[2]).toMatch(/^Pi Harness · Pi \d+$/);
    expect(tabs[2].getAttribute("aria-selected")).toBe("true");
    expect(store.getState().harness.liveCockpitSessionId).toBe(13);
  });

  it("opens Cockpit Session when an existing Sidebar Pi Sessions row is clicked", async () => {
    const { store } = renderPiSessionPanel();

    store.dispatch(
      harnessSlice.actions.piRpcSessionRegistered({
        cockpitSessionId: 11,
        rpcSessionId: "kanban-task-workflow-20260607-120004",
        label: "T0183 kanban-pi-session-tab-task-naming",
      }),
    );
    store.dispatch(
      harnessSlice.actions.piRpcSessionRegistered({
        cockpitSessionId: 12,
        rpcSessionId: "guided-create-task-20260620-224042Z",
        label: "Create task · sidebar-pi-sessions-open-cockpit-session · E0007",
      }),
    );
    store.dispatch(harnessSlice.actions.liveSessionChanged(11));
    store.dispatch(uiPrefsSlice.actions.cockpitRailPanelSet("trace"));

    const secondTab = await openSessions().findByRole("tab", {
      name: /Create task · sidebar-pi-sessions-open-cockpit-session · E0007/,
    });
    fireEvent.click(secondTab);

    await waitFor(() => expect(secondTab.getAttribute("aria-selected")).toBe("true"));
    const state = store.getState();
    expect(state.harness.liveCockpitSessionId).toBe(12);
    expect(state.uiPrefs.cockpitVisible).toBe(true);
    expect(state.uiPrefs.activeCockpitRailPanel).toBe("session");
    expect(state.tabs.activeTabId).toBe(LIVE_COCKPIT_TAB_ID);
  });

  it("preserves the active Cockpit rail panel when switching rows while Cockpit is visible", async () => {
    const store = createStore({
      uiPrefs: {
        sidebarView: "tasks",
        sidebarWidth: 280,
        hideDone: false,
        activeCockpitRailPanel: "trace",
        notifications: [],
        workspaceError: null,
        sidebarHidden: false,
        defaultPiModel: null,
        defaultPiThinkingLevel: null,
        cockpitVisible: true,
        recentsPickerVisible: false,
      },
    });
    renderPiSessionPanel(store);

    store.dispatch(
      harnessSlice.actions.piRpcSessionRegistered({
        cockpitSessionId: 11,
        rpcSessionId: "kanban-task-workflow-20260607-120004",
        label: "T0183 kanban-pi-session-tab-task-naming",
      }),
    );
    store.dispatch(
      harnessSlice.actions.piRpcSessionRegistered({
        cockpitSessionId: 12,
        rpcSessionId: "guided-create-task-20260620-224042Z",
        label: "Create task · sidebar-pi-sessions-open-cockpit-session · E0007",
      }),
    );
    store.dispatch(harnessSlice.actions.liveSessionChanged(11));

    const secondTab = await openSessions().findByRole("tab", {
      name: /Create task · sidebar-pi-sessions-open-cockpit-session · E0007/,
    });
    fireEvent.click(secondTab);

    await waitFor(() => expect(secondTab.getAttribute("aria-selected")).toBe("true"));
    const state = store.getState();
    expect(state.harness.liveCockpitSessionId).toBe(12);
    expect(state.uiPrefs.cockpitVisible).toBe(true);
    expect(state.uiPrefs.activeCockpitRailPanel).toBe("trace");
    expect(state.tabs.activeTabId).toBe(LIVE_COCKPIT_TAB_ID);
  });

  it.each([
    {
      kind: "guided Create task",
      registration: {
        cockpitSessionId: 13,
        rpcSessionId: "guided-create-task-20260615-161900Z",
        label: "Create task · Friction scan · E0007",
      },
    },
    ...[
      { kind: "Kanban Start task", suffix: "" },
      { kind: "Kanban Resume task", suffix: "-resume-2" },
    ].map(({ kind, suffix }) => ({
      kind,
      registration: {
        cockpitSessionId: 12,
        rpcSessionId: `kanban-task-workflow-20260616-090605${suffix}`,
        label: "T0249 kanban-start-pi-tab-focus",
        context: {
          runId: "workflow-20260616-090605",
          epicId: "E0007",
          taskId: "T0249",
          taskSlug: "kanban-start-pi-tab-focus",
          taskPath: "/ws/epics/E0007-repohub-gui/T0249-kanban-start-pi-tab-focus",
        },
      },
    })),
    {
      kind: "generic non-guided Pi",
      registration: {
        cockpitSessionId: 12,
        rpcSessionId: "kanban-task-workflow-20260607-120005",
        label: "T0184 another-kanban-task",
      },
    },
  ])(
    "keeps $kind in the background on registration alone and follows explicit live selection",
    async ({ registration }) => {
      const { store } = renderPiSessionPanel();
      store.dispatch(
        harnessSlice.actions.piRpcSessionRegistered({
          cockpitSessionId: 11,
          rpcSessionId: "kanban-task-workflow-20260607-120004",
          label: "T0183 kanban-pi-session-tab-task-naming",
        }),
      );
      store.dispatch(harnessSlice.actions.liveSessionChanged(11));
      const existingTab = await openSessions().findByRole("tab", {
        name: /T0183 kanban-pi-session-tab-task-naming/,
      });
      fireEvent.click(existingTab);
      expect(existingTab.getAttribute("aria-selected")).toBe("true");

      act(() => store.dispatch(piRpcSessionRegistered(structuredClone(registration))));
      const newTab = await openSessions().findByRole("tab", {
        name: (name) => name.includes(registration.label),
      });
      expect(existingTab).toHaveAttribute("aria-selected", "true");
      expect(newTab).toHaveAttribute("aria-selected", "false");

      act(() => store.dispatch(userLiveSessionChanged(registration.cockpitSessionId)));
      expect(newTab).toHaveAttribute("aria-selected", "true");
      expect(existingTab).toHaveAttribute("aria-selected", "false");
    },
  );

  it("focuses a repeated Kanban Resume that reuses the RPC id with a new Cockpit session", async () => {
    const { store } = renderPiSessionPanel();
    const resumed = (cockpitSessionId: number) => ({
      cockpitSessionId,
      rpcSessionId: "kanban-task-workflow-20260616-090605-resume-2",
      label: "T0249 kanban-start-pi-tab-focus",
      context: {
        runId: "workflow-20260616-090605",
        epicId: "E0007",
        taskId: "T0249",
        taskSlug: "kanban-start-pi-tab-focus",
        taskPath: "/ws/epics/E0007-repohub-gui/T0249-kanban-start-pi-tab-focus",
      },
    });
    store.dispatch(harnessSlice.actions.piRpcSessionRegistered(resumed(12)));
    store.dispatch(harnessSlice.actions.liveSessionChanged(12));
    await openSessions().findByRole("tab", { name: /T0249 kanban-start-pi-tab-focus/ });
    store.dispatch(harnessSlice.actions.piRpcSessionUnregistered(12));
    store.dispatch(
      harnessSlice.actions.piRpcSessionRegistered({
        cockpitSessionId: 13,
        rpcSessionId: "pi-session-other",
        label: "Other Pi",
      }),
    );
    store.dispatch(harnessSlice.actions.liveSessionChanged(13));
    const other = await openSessions().findByRole("tab", { name: /Other Pi/ });
    fireEvent.click(other);
    expect(other.getAttribute("aria-selected")).toBe("true");

    store.dispatch(harnessSlice.actions.piRpcSessionRegistered(resumed(14)));
    store.dispatch(harnessSlice.actions.liveSessionChanged(14));
    const again = await openSessions().findByRole("tab", {
      name: /T0249 kanban-start-pi-tab-focus/,
    });
    await waitFor(() => expect(again.getAttribute("aria-selected")).toBe("true"));
    expect(other.getAttribute("aria-selected")).toBe("false");
  });

  it("persists typed /name commands before syncing the visible Pi label", async () => {
    const { store } = renderPiSessionPanel();
    fireEvent.click(screen.getByTitle("New Pi Harness Session"));

    const textarea = await waitForActivePiTextarea();
    fireEvent.change(textarea, { target: { value: "/name SmokeBridge" } });
    fireEvent.keyDown(textarea, { key: "Enter" });

    await waitFor(() => expect(screen.getByText("SmokeBridge")).toBeDefined());
    expect(mockPiRpcSendRawAndWaitForResponsePayload).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringContaining('"type":"set_session_name","name":"SmokeBridge"'),
      ["set_session_name"],
    );
    expect(store.getState().harness.piRpcSessionLabelByCockpitId[7]).toBe("SmokeBridge");
  });

  it("keeps the local Pi label unchanged when a /name RPC response fails", async () => {
    const { store } = renderPiSessionPanel();
    fireEvent.click(screen.getByTitle("New Pi Harness Session"));

    const textarea = await waitForActivePiTextarea();
    mockPiRpcSendRawAndWaitForResponsePayload.mockResolvedValueOnce({
      sessionId: "s1",
      command: "set_session_name",
      data: { error: "rename denied" },
      success: false,
    });
    const originalLabel = openSessions()
      .getByRole("tab")
      .querySelector(".pi-session-tab-label span:last-child")?.textContent;
    fireEvent.change(textarea, { target: { value: "/name RejectedName" } });
    fireEvent.keyDown(textarea, { key: "Enter" });

    await waitFor(() => {
      const state = store.getState();
      const session = Object.values(state.piRpc.sessions).find((entry) =>
        String(entry.error ?? "").includes("rename denied"),
      );
      expect(session?.status).toBe("error");
    });
    expect(screen.queryByText("RejectedName")).toBeNull();
    expect(
      openSessions().getByRole("tab").querySelector(".pi-session-tab-label span:last-child")
        ?.textContent,
    ).toBe(originalLabel);
    expect(store.getState().harness.piRpcSessionLabelByCockpitId[7]).not.toBe("RejectedName");
  });

  it("preserves command-driven renames for externally registered Kanban Pi tabs", async () => {
    const promptSpy = vi.spyOn(window, "prompt").mockReturnValue("Operator label");
    const { store } = renderPiSessionPanel();

    store.dispatch(
      harnessSlice.actions.piRpcSessionRegistered({
        cockpitSessionId: 11,
        rpcSessionId: "kanban-task-workflow-20260607-120004",
        label: "T0183 kanban-pi-session-tab-task-naming",
      }),
    );
    store.dispatch(harnessSlice.actions.liveSessionChanged(11));

    await waitFor(() =>
      expect(
        openSessions().getByRole("tab", { name: /T0183 kanban-pi-session-tab-task-naming/ }),
      ).toBeDefined(),
    );

    const textarea = await waitForActivePiTextarea();
    fireEvent.change(textarea, { target: { value: "/name Operator label" } });
    fireEvent.keyDown(textarea, { key: "Enter" });

    await waitFor(() => expect(screen.getByText("Operator label")).toBeDefined());
    expect(promptSpy).not.toHaveBeenCalled();
    expect(mockPiRpcSendRawAndWaitForResponsePayload).toHaveBeenCalledWith(
      "kanban-task-workflow-20260607-120004",
      expect.stringContaining('"type":"set_session_name","name":"Operator label"'),
      ["set_session_name"],
    );
    expect(store.getState().harness.piRpcSessionLabelByCockpitId[11]).toBe("Operator label");

    store.dispatch(
      harnessSlice.actions.piRpcSessionRegistered({
        cockpitSessionId: 11,
        rpcSessionId: "kanban-task-workflow-20260607-120004",
        label: "T0183 kanban-pi-session-tab-task-naming",
      }),
    );
    expect(screen.getByText("Operator label")).toBeDefined();
    promptSpy.mockRestore();
  });

  it("clears Pi RPC and cockpit Redux state when a Pi tab is closed", async () => {
    const { store } = renderPiSessionPanel();
    fireEvent.click(screen.getByTitle("New Pi Harness Session"));

    await waitFor(() => expect(openSessions().getByRole("tab")).toBeDefined());

    store.dispatch(harnessSlice.actions.agentBusy({ sessionId: 7 }));
    store.dispatch(sessionsSlice.actions.taskRemembered({ sessionId: 7, taskPath: "/ws/task" }));

    fireEvent.click(screen.getByText("×"));

    await waitFor(() => expect(mockPiRpcCloseSession).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByText("No AI session open")).toBeDefined());

    const state = store.getState();
    expect(state.piRpc.sessions).toEqual({});
    expect(state.harness.piRpcSessionIds).toEqual([]);
    expect(state.harness.piRpcSessionIdByCockpitId).toEqual({});
    expect(state.harness.piRpcSessionLabelByCockpitId).toEqual({});
    expect(state.harness.liveCockpitSessionId).toBe(null);
    expect(state.sessions.byId[7]).toBeUndefined();
  });

  it("renders without crashing with no workspace", () => {
    const store = createStore({
      workspace: { summary: null, directoryEntries: {}, expandedPaths: [], loadingDirectories: [] },
    });
    const { container } = renderPiSessionPanel(store);
    expect(container.querySelector(".pi-sessions-sidebar-surface")).toBeDefined();
  });

  it("applies explicit model override to a new manual Pi session, skipping App Settings default model", async () => {
    mockPiRpcGetAvailableModelsSnapshot.mockResolvedValueOnce({
      models: [{ provider: "anthropic", id: "claude-sonnet-4-20250514" }],
    });
    const store = createStore({
      uiPrefs: {
        sidebarView: "tasks",
        sidebarWidth: 280,
        hideDone: false,
        activeCockpitRailPanel: "session",
        notifications: [],
        workspaceError: null,
        sidebarHidden: false,
        defaultPiModel: { provider: "openai", id: "gpt-4" },
        defaultPiThinkingLevel: null,
        cockpitVisible: false,
        recentsPickerVisible: false,
      },
    });
    renderPiSessionPanel(store);

    fireEvent.click(screen.getByTitle("New Pi Session with Model Override"));

    await waitFor(() =>
      expect(mockPiRpcSendRaw).toHaveBeenCalledWith(
        expect.stringMatching(/^pi-session-/),
        JSON.stringify({ type: "set_model", provider: "openai", modelId: "gpt-5" }),
      ),
    );
    const calls = mockPiRpcSendRaw.mock.calls;
    const modelCalls = calls.filter(
      ([_sid, payload]: [string, string]) =>
        typeof payload === "string" && payload.includes('"type":"set_model"'),
    );
    expect(modelCalls).toHaveLength(1);
    expect(store.getState().uiPrefs.workspaceError).toBeNull();
  });

  it("applies explicit thinking override to a new manual Pi session, skipping App Settings default thinking", async () => {
    const store = createStore({
      uiPrefs: {
        sidebarView: "tasks",
        sidebarWidth: 280,
        hideDone: false,
        activeCockpitRailPanel: "session",
        notifications: [],
        workspaceError: null,
        sidebarHidden: false,
        defaultPiModel: null,
        defaultPiThinkingLevel: "low",
        cockpitVisible: false,
        recentsPickerVisible: false,
      },
    });
    renderPiSessionPanel(store);

    fireEvent.click(screen.getByTitle("New Pi Session with Thinking Override"));

    await waitFor(() =>
      expect(mockPiRpcSendRaw).toHaveBeenCalledWith(
        expect.stringMatching(/^pi-session-/),
        JSON.stringify({ type: "set_thinking_level", level: "high" }),
      ),
    );
    const calls = mockPiRpcSendRaw.mock.calls;
    const thinkingCalls = calls.filter(
      ([_sid, payload]: [string, string]) =>
        typeof payload === "string" && payload.includes("set_thinking_level"),
    );
    expect(thinkingCalls).toHaveLength(1);
    expect(store.getState().uiPrefs.workspaceError).toBeNull();
  });

  it("surfaces model override apply failure as a non-fatal warning without aborting the session", async () => {
    mockPiRpcSendRaw.mockRejectedValueOnce(new Error("Connection lost"));
    const { store } = renderPiSessionPanel();

    fireEvent.click(screen.getByTitle("New Pi Session with Model Override"));

    await waitFor(() => {
      const state = store.getState();
      expect(state.uiPrefs.workspaceError).toContain("Model override could not be applied");
    });
    await waitFor(() => expect(openSessions().getByRole("tab")).toBeDefined());
    const state = store.getState();
    expect(state.harness.piRpcSessionIds).toEqual([7]);
  });

  it("surfaces thinking override apply failure as a non-fatal warning without aborting the session", async () => {
    mockPiRpcSendRaw.mockRejectedValueOnce(new Error("Unsupported level"));
    const store = createStore();
    renderPiSessionPanel(store);

    fireEvent.click(screen.getByTitle("New Pi Session with Thinking Override"));

    await waitFor(() => {
      const state = store.getState();
      expect(state.uiPrefs.workspaceError).toContain(
        "Pi thinking override high could not be applied",
      );
    });
    await waitFor(() => expect(openSessions().getByRole("tab")).toBeDefined());
    const state = store.getState();
    expect(state.harness.piRpcSessionIds).toEqual([7]);
  });
});
