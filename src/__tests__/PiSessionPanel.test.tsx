import { useState } from "react";
import { assert, describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  act,
  cleanup as cleanupView,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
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
    workspace: {
      ...workspaceSlice.getInitialState(),
      summary: { root: "/ws", epics: [], repos: [] },
    },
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
  const [showSessionRail, setShowSessionRail] = useState(true);
  const { canOpenPiSession, openPiSession } = usePiSessionShell();
  const model = { provider: "openai", id: "gpt-5" };
  const launches: [string, Omit<Parameters<typeof openPiSession>[0], "showCockpit">][] = [
    ["New Pi Harness Session", {}],
    ["New Pi Session with Model Override", { overrides: { model } }],
    ["New Pi Session with Thinking Override", { overrides: { thinkingLevel: "high" } }],
    [
      "New Pi Session with Initial Prompt",
      {
        label: "Harness sync repair",
        sessionName: "Harness sync repair",
        initialPrompt: "Repair harness sync drift",
        overrides: { model },
      },
    ],
    [
      "New Pi Session with Resume Picker",
      { openResumePicker: true, overrides: { thinkingLevel: "high" } },
    ],
    [
      "New Pi Session with Selected Resume",
      {
        label: selectedLabel,
        resumeSession: {
          id: "session-1",
          path: "/tmp/session.jsonl",
          label: resumeLabel,
          timestamp: "2026-07-22T10:00:00Z",
        },
        overrides: { model, thinkingLevel: "high" },
      },
    ],
  ];
  return (
    <>
      {launches.map(([title, options]) => (
        <button
          key={title}
          type="button"
          onClick={() => openPiSession({ showCockpit: true, ...options })}
          disabled={!canOpenPiSession}
          title={title}
        />
      ))}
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

function openSessions() {
  return within(screen.getByRole("tabpanel", { name: "Open" }));
}

function sessionTabs() {
  return openSessions().getAllByRole("tab");
}

function launch(title: string) {
  fireEvent.click(screen.getByTitle(title));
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

const taskRow = {
  cockpitSessionId: 11,
  rpcSessionId: "kanban-task-workflow-20260607-120004",
  label: "T0183 kanban-pi-session-tab-task-naming",
};
const creatorRow = {
  cockpitSessionId: 12,
  rpcSessionId: "guided-create-task-20260620-224042Z",
  label: "Create task · sidebar-pi-sessions-open-cockpit-session · E0007",
};

function registerRows(store: ReturnType<typeof createStore>, rows = [taskRow, creatorRow]) {
  act(() => {
    for (const row of rows) store.dispatch(harnessSlice.actions.piRpcSessionRegistered(row));
    store.dispatch(harnessSlice.actions.liveSessionChanged(rows[0].cockpitSessionId));
  });
}

function ids(store: ReturnType<typeof createStore>) {
  return store.getState().harness.piRpcSessionIds;
}

function live(store: ReturnType<typeof createStore>) {
  return store.getState().harness.liveCockpitSessionId;
}

async function waitForIds(
  store: ReturnType<typeof createStore>,
  match: "toEqual" | "toContain",
  expected: unknown,
) {
  await waitFor(() => expect(ids(store))[match](expected));
}

function sentTypes(mock: { mock: { calls: unknown[][] } }, sessionId?: string) {
  return mock.mock.calls
    .filter(([sid]) => sessionId === undefined || sid === sessionId)
    .map(([, json]) => JSON.parse(json as string).type as string);
}

function selectedResumeStore(tasks: { id: string; path: string }[] = []) {
  return createStore({
    workspace: {
      summary: {
        root: "/ws",
        epics: [
          { id: "E0005", tasks: [] },
          { id: "E0007", tasks },
        ],
        repos: [],
      },
    },
    selection: { epicId: "E0005", taskPath: null, browsedPath: null },
  });
}

function expectResumeWithoutAuthority(
  store: ReturnType<typeof createStore>,
  launch: Record<string, unknown> = {},
) {
  expect(mockPiRpcStartSession).toHaveBeenCalledWith(expect.any(String), undefined, {
    sessionContext: null,
    sessionPath: "/tmp/session.jsonl",
    ...launch,
  });
  expect(store.getState().sessions.byId[7]?.taskPath ?? null).toBeNull();
  expect(mockPiRpcSendInput).not.toHaveBeenCalled();
  expect(sentTypes(mockPiRpcSendRawAndWaitForResponsePayload)).not.toContain("set_session_name");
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
    expect(live(store)).toBe(22);
    expect(openSessions().getByRole("button", { name: `Unpin ${epicPin.label}` })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    const pinned = showPinnedSessions();
    expect(pinned.getByRole("heading", { name: "E0005 · smoke" })).toBeVisible();
    const openPin = pinned.getByRole("button", { name: epicPin.label, description: "Open" });
    fireEvent.click(openPin);
    expect(openPin).toHaveAttribute("aria-current", "true");
    expect(live(store)).toBe(21);
    expect(mockPiRpcStartSession).not.toHaveBeenCalled();
    fireEvent.click(pinned.getByRole("button", { name: `Unpin ${epicPin.label}` }));
    expect(pinned.getByText("No pinned sessions")).toBeVisible();
    fireEvent.click(screen.getByRole("tab", { name: "Open" }));
    expect(sessionTabs()).toHaveLength(sessions.length);
  });

  it("renders a single heading for each interleaved epic and Other in Pinned", async () => {
    const epics = ["E0005", "E0005", "E0007", undefined, "E0005", "E0009", "E0005", undefined];
    savePinnedSessions(
      "/ws",
      epics.map((epicId, i) => ({
        ...epicPin,
        path: `/tmp/pin-${i}.jsonl`,
        label: `Pin ${i}`,
        epicId,
      })),
    );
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
    await waitFor(() =>
      expect(
        pinned
          .getAllByRole("button", { name: /^Pin \d+$/, description: "Closed" })
          .map((row) => row.getAttribute("aria-label")),
      ).toEqual([0, 1, 4, 6, 2, 5, 3, 7].map((i) => `Pin ${i}`)),
    );
  });

  it("reopens a renamed closed pin from its exact file with its refreshed epic", async () => {
    savePinnedSessions("/ws", [{ ...epicPin, epicId: "E0007" }]);
    mockPiRpcResolveSessionPath.mockResolvedValue(epicPin.path);
    mockPiRpcLoadSessionActivity.mockResolvedValue({
      sessionPath: epicPin.path,
      entries: [],
      savedEpicGrouping: { workspaceRoot: "/ws", epicId: null, displayType: "epic" },
      savedSettings: { model: { provider: "fixture", id: "saved-B" }, thinkingLevel: "high" },
    });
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
    const label = "Renamed assistant";
    act(() =>
      store.dispatch(
        harnessSlice.actions.piRpcSessionLabelChanged({ cockpitSessionId: 21, label }),
      ),
    );
    fireEvent.click(openSessions().getByRole("button", { name: `Close ${label}` }));
    await waitFor(() => expect(openSessions().getByText("No AI sessions")).toBeVisible());
    const pinned = showPinnedSessions();
    const closed = await pinned.findByRole("button", { name: label, description: "Closed" });
    expect(pinned.getAllByRole("heading").map((heading) => heading.textContent)).toEqual([
      "E0005 · smoke",
    ]);
    fireEvent.click(closed);
    await waitFor(() =>
      expect(mockPiRpcStartSession).toHaveBeenCalledWith(expect.any(String), undefined, {
        sessionContext: null,
        displayType: "epic",
        sessionPath: epicPin.path,
      }),
    );
    expect(mockPiRpcLoadSessionActivity).toHaveBeenCalledWith(epicPin.path);
    expect(await pinned.findByRole("button", { name: label, description: "Open" })).toHaveAttribute(
      "aria-current",
      "true",
    );
    expect(mockPiRpcSendInput).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("tab", { name: "Open" }));
    expect(openSessions().getByRole("heading", { name: "E0005 · smoke" })).toBeVisible();
    expect(
      openSessions().getByRole("tab", { name: new RegExp(label) }),
    ).toHaveAccessibleDescription("Epic assistant");
  });

  it.each(["missing file", "workspace change"])(
    "does not resume a pinned session after %s",
    async (kind) => {
      savePinnedSessions("/ws", [epicPin]);
      let resolve!: (path: string) => void;
      if (kind === "missing file") mockPiRpcResolveSessionPath.mockResolvedValue(null);
      else
        mockPiRpcResolveSessionPath.mockResolvedValueOnce(epicPin.path).mockReturnValueOnce(
          new Promise((done) => {
            resolve = done;
          }),
        );
      const { store } = renderPiSessionPanel();
      const pinned = showPinnedSessions();
      const row = await pinned.findByRole("button", {
        name: epicPin.label,
        description: kind === "missing file" ? "Session file unavailable" : "Closed",
      });
      if (kind === "missing file") {
        expect(row).toBeDisabled();
        fireEvent.click(pinned.getByRole("button", { name: `Unpin ${epicPin.label}` }));
      } else {
        fireEvent.click(row);
        act(() =>
          store.dispatch(
            workspaceSlice.actions.workspaceLoaded(makeWorkspaceSummary({ root: "/different" })),
          ),
        );
        await act(async () => resolve(epicPin.path));
      }
      expect(pinned.getByText("No pinned sessions")).toBeVisible();
      expect(mockPiRpcStartSession).not.toHaveBeenCalled();
    },
  );

  it("opens only with a workspace and registers the live Cockpit session", async () => {
    renderPiSessionPanel(createStore({ workspace: { summary: null } }));
    expect(screen.getByTitle("New Pi Harness Session")).toBeDisabled();
    expect(screen.getByText("No AI session open")).toBeVisible();
    cleanupView();
    const { store } = renderPiSessionPanel();
    launch("New Pi Harness Session");
    expect(await openSessions().findByRole("tab")).toBeVisible();
    expect(store.getState().harness).toMatchObject({
      piRpcSessionIds: [7],
      liveCockpitSessionId: 7,
    });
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
      await waitForIds(store, "toContain", 7);
      expect(chosen).toHaveAttribute("aria-selected", "true");
      expect(selectCockpitTaskPath(store.getState() as RootState)).toBe(
        "/ws/epics/E0001/T0001-chosen",
      );
      expect(pending).toHaveAttribute("aria-selected", "false");

      fireEvent.click(pending);
      expect(pending).toHaveAttribute("aria-selected", "true");
      expect(live(store)).toBe(7);
    },
  );

  it("lands only the newest pending launch without changing editor navigation", async () => {
    const first = deferredStartup();
    const second = deferredStartup();
    mockPiRpcStartSession.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { store } = renderPiSessionPanel();
    const start = screen.getByTitle("New Pi Harness Session");
    fireEvent.click(start);
    fireEvent.click(start);
    const selected = openSessions().getByRole("tab", { selected: true });
    fireEvent.click(selected);
    const file = "project-file:/ws/README.md";
    act(() => store.dispatch(userTabActivated(file)));
    const activation = store.getState().tabs.activationRequestId;
    await act(async () => second.resolve(8));
    await act(async () => first.resolve(7));
    expect(store.getState().harness).toMatchObject({
      piRpcSessionIds: [8, 7],
      liveCockpitSessionId: 8,
    });
    expect(openSessions().getByRole("tab", { selected: true })).toBe(selected);
    expect(store.getState().tabs).toMatchObject({
      activeTabId: file,
      activationRequestId: activation,
    });
  });

  it.each(["rejects", "succeeds", "looks up capabilities", "is unmounted"])(
    "does not publish a closed launch when startup %s late",
    async (scenario) => {
      const store = createStore();
      if (scenario === "looks up capabilities")
        store.dispatch(uiPrefsSlice.actions.defaultPiModelSet({ provider: "openai", id: "gpt-5" }));
      let settle!: () => void;
      if (scenario === "looks up capabilities") {
        mockPiRpcGetAvailableModelsSnapshot.mockReturnValueOnce(
          new Promise((done) => {
            settle = () => done({ models: [{ provider: "openai", id: "gpt-5" }] });
          }),
        );
      } else {
        mockPiRpcStartSession.mockReturnValueOnce(
          new Promise<number>((done, fail) => {
            settle = () => (scenario === "rejects" ? fail(new Error("late")) : done(7));
          }),
        );
      }
      const view = renderPiSessionPanel(store);
      fireEvent.click(
        screen.getByTitle(
          scenario === "looks up capabilities"
            ? "New Pi Harness Session"
            : "New Pi Session with Resume Picker",
        ),
      );
      if (scenario === "looks up capabilities")
        await waitFor(() => expect(mockPiRpcGetAvailableModelsSnapshot).toHaveBeenCalled());
      if (scenario === "is unmounted") view.unmount();
      else fireEvent.click(screen.getByRole("button", { name: /^Close Pi \d+$/ }));
      await act(async () => settle());
      if (scenario !== "is unmounted") expect(store.getState().piRpc.sessions).toEqual({});
      expect(store.getState().harness).toMatchObject({
        piRpcSessionIds: [],
        liveCockpitSessionId: null,
      });
      expect(mockPiRpcSendRaw).not.toHaveBeenCalled();
      if (scenario !== "looks up capabilities")
        expect(mockPiRpcSendRawAndWaitForResponsePayload).not.toHaveBeenCalled();
      if (scenario !== "is unmounted")
        expect(screen.queryByRole("tab", { name: /^Pi \d+/ })).toBeNull();
    },
  );

  it("protects launch, draft switch, selected resume and close through the real lifecycle and store", async () => {
    mockPiRpcStartSession.mockResolvedValueOnce(7).mockResolvedValueOnce(8);
    const { store } = renderPiSessionPanel();
    launch("New Pi Harness Session");
    const textarea = await waitForActivePiTextarea();
    const firstId = mockPiRpcStartSession.mock.calls[0][0];
    fireEvent.change(textarea, { target: { value: "preserved draft" } });
    launch("New Pi Session with Selected Resume");
    await waitFor(() =>
      expect(mockPiRpcLoadSessionActivity).toHaveBeenCalledWith("/tmp/session.jsonl"),
    );
    await waitFor(() => expect(live(store)).toBe(8));
    const secondId = mockPiRpcStartSession.mock.calls[1][0];
    expect(store.getState().harness.piRpcSessionIdByCockpitId).toMatchObject({
      7: firstId,
      8: secondId,
    });
    expect(store.getState().tabs.activeTabId).toBe(LIVE_COCKPIT_TAB_ID);
    expect(getActivePiTextarea().value).toBe("");
    fireEvent.click(openSessions().getByRole("tab", { selected: false }));
    expect(getActivePiTextarea().value).toBe("preserved draft");
    expect(live(store)).toBe(7);
    const active = openSessions().getByRole("tab", { selected: true });
    fireEvent.click(active.querySelector("[role=button]")!);
    await waitFor(() => expect(mockPiRpcCloseSession).toHaveBeenCalledWith(firstId));
    expect(ids(store)).toEqual([8]);
    expect(live(store)).toBe(8);
    expect(store.getState().piRpc.sessions[firstId]).toBeUndefined();
    fireEvent.click(screen.getByRole("button", { name: /^Close Pi \d+$/ }));
    await waitFor(() => expect(mockPiRpcCloseSession).toHaveBeenCalledWith(secondId));
    expect(ids(store)).toEqual([]);
    expect(live(store)).toBeNull();
    expect(store.getState().piRpc.sessions).toEqual({});
    expect(openSessions().queryByRole("tab")).toBeNull();
  });

  it("projects resumed row status from current session facts", async () => {
    const { store } = renderPiSessionPanel();
    launch("New Pi Session with Selected Resume");
    await waitForIds(store, "toEqual", [7]);
    const sid = store.getState().harness.piRpcSessionIdByCockpitId[7];
    const tab = openSessions().getByRole("tab", { selected: true });
    const status = () => tab.parentElement!.querySelector(".pi-session-tab-subtitle");
    expect(store.getState().piRpc.sessions[sid].status).toBe("connected");
    expect(tab).toHaveClass("pi-session-tab-status-idle");
    expect(mockPiRpcSendInput).not.toHaveBeenCalled();
    const actions = piRpcSlice.actions;
    for (const [action, label] of [
      [null, "idle"],
      [actions.turnRunning(sid), "running"],
      [actions.turnIdle(sid), "idle"],
      [actions.sessionDisconnected(sid), "disconnected"],
      [actions.sessionError({ sessionId: sid, message: "failure" }), "error"],
      [actions.sessionDisconnected(sid), "error"],
    ] as const) {
      if (action) act(() => store.dispatch(action));
      expect(status()).toHaveTextContent(label);
    }
  });

  it.each([
    "New Pi Harness Session",
    "New Pi Session with Resume Picker",
    "New Pi Session with Selected Resume",
    "switched away",
  ])("keeps a startup rejection on its own tab: %s", async (scenario) => {
    let reject!: (reason: unknown) => void;
    mockPiRpcStartSession.mockReturnValueOnce(
      new Promise<number>((_done, fail) => {
        reject = fail;
      }),
    );
    const { store } = renderPiSessionPanel();
    const switched = scenario === "switched away";
    fireEvent.click(screen.getByTitle(switched ? "New Pi Session with Resume Picker" : scenario));
    await waitFor(() => expect(mockPiRpcStartSession).toHaveBeenCalled());
    const failedId = mockPiRpcStartSession.mock.calls[0][0];
    if (switched) {
      launch("New Pi Harness Session");
      await waitForIds(store, "toEqual", [7]);
    }
    await act(async () => reject("Bundled Pi entrypoint missing: /diagnostic/cli.js"));
    expect(store.getState().piRpc.sessions[failedId]).toMatchObject({
      status: "error",
      isConnected: false,
      isRunning: false,
      error: expect.stringContaining("Bundled Pi entrypoint missing"),
    });
    expect(ids(store)).toEqual(switched ? [7] : []);
    expect(screen.queryByText("Connecting…")).toBeNull();
    if (switched) {
      expect(live(store)).toBe(7);
      expect(document.querySelector(".pi-session.active .pi-error-banner")).toBeNull();
      fireEvent.click(openSessions().getByRole("tab", { selected: false }));
    } else {
      expect(sessionTabs()).toHaveLength(1);
      expect(mockPiRpcSendRawAndWaitForResponsePayload).not.toHaveBeenCalled();
      expect(mockPiRpcSendRaw).not.toHaveBeenCalled();
    }
    expect(document.querySelector(".pi-error-banner")).toHaveTextContent(
      "Bundled Pi entrypoint missing",
    );
    expect(mockPiRpcSendInput).not.toHaveBeenCalled();
  });

  it("restores multiline layout and selection through session and rail navigation", async () => {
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
    renderPiSessionPanel();
    const write = (value: string, start: number, end: number, direction?: "backward") => {
      const input = getActivePiTextarea();
      fireEvent.change(input, { target: { value } });
      input.focus();
      input.setSelectionRange(start, end, direction);
      fireEvent.select(input);
    };
    const expectDraft = (value: string, height: string, selection: unknown[]) => {
      const input = getActivePiTextarea();
      expect(input).toHaveValue(value);
      expect(input.style.height).toBe(height);
      expect(
        [input.selectionStart, input.selectionEnd, input.selectionDirection].slice(
          0,
          selection.length,
        ),
      ).toEqual(selection);
    };
    const long = "one 😀\ntwo\nthree\nfour\nfive";
    launch("New Pi Harness Session");
    await waitForActivePiTextarea();
    write(long, 2, 8, "backward");
    launch("New Pi Harness Session");
    await waitFor(() => expect(sessionTabs()).toHaveLength(2));
    await waitFor(() => expect(getActivePiTextarea()).toHaveValue(""));
    write("short", 3, 3);
    for (let i = 0; i < 2; i++) {
      fireEvent.click(sessionTabs()[0]);
      expectDraft(long, "120px", [2, 8, "backward"]);
      expect(getActivePiTextarea().style.overflowY).toBe("auto");
      fireEvent.click(screen.getByText("General rail"));
      await observers.triggerResize();
      fireEvent.click(screen.getByText("Session rail"));
      await observers.triggerResize();
      expectDraft(long, "120px", []);
      fireEvent.click(sessionTabs()[1]);
      expectDraft("short", "32px", [3, 3]);
    }
    fireEvent.click(getActiveSendButton());
    expectDraft("", "32px", []);
  });

  it("connects compose/send, transcript identity, questionnaire answers and draft switch/back", async () => {
    mockPiRpcStartSession.mockResolvedValueOnce(7).mockResolvedValueOnce(8);
    const { store } = renderPiSessionPanel();
    launch("New Pi Harness Session");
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
    launch("New Pi Harness Session");
    await waitFor(() => expect(sessionTabs()).toHaveLength(2));
    expect(getActivePiTextarea()).toHaveValue("");
    fireEvent.click(sessionTabs()[0]);
    expect(getActivePiTextarea()).toHaveValue("Retained follow-up");
    expect(store.getState().piRpc.sessions[sessionId]).toEqual(firstState);
  });

  function activePiPanel() {
    const panel = document.querySelector<HTMLElement>(".pi-session.active .pi-panel");
    assert(panel, "Expected the selected session panel");
    return within(panel);
  }

  it.each(["comment", "multi-select"])(
    "keeps %s drafts through navigation but not across close",
    async (kind) => {
      const { store } = renderPiSessionPanel();
      const comment = kind === "comment";
      const text = "Only commentary\nNo answers yet";
      const questions = comment
        ? [{ id: "scope", label: "Scope", prompt: "Choose scope", options: ["Minimal"] }]
        : [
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
          ];
      const delta = `~~~json\n${JSON.stringify({ type: "pivan-questionnaire", questions })}\n~~~`;
      const register = (sessionId: string, cockpitSessionId: number) =>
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
            piRpcSessionRegistered({ rpcSessionId: sessionId, cockpitSessionId, label: sessionId }),
          );
          store.dispatch(userLiveSessionChanged(cockpitSessionId));
        });
      const field = "Additional comments (optional)";
      const axes = "Readable axes";
      const hover = "Hover read-out";
      const send = () => screen.getByRole("button", { name: "Send answers to Pi" });
      const select = async (label: string) =>
        fireEvent.click(await openSessions().findByRole("tab", { name: new RegExp(label) }));
      const expectDraft = (kept: boolean) => {
        if (comment) expect(activePiPanel().getByLabelText(field)).toHaveValue(kept ? text : "");
        else
          for (const label of [axes, hover])
            expect((activePiPanel().getByLabelText(label) as HTMLInputElement).checked).toBe(kept);
      };
      register("draft-one", 41);
      if (comment) {
        fireEvent.change(await activePiPanel().findByLabelText(field), { target: { value: text } });
        expect(send()).toBeDisabled();
      } else {
        for (const label of [axes, hover])
          fireEvent.click(await activePiPanel().findByLabelText(label));
      }
      for (const rail of ["General rail", "Session rail"]) fireEvent.click(screen.getByText(rail));
      await activePiPanel().findByLabelText(comment ? field : axes);
      expectDraft(true);
      register("draft-two", 42);
      await select("draft-two");
      expectDraft(false);
      if (comment)
        fireEvent.change(activePiPanel().getByLabelText(field), {
          target: { value: "Other session" },
        });
      await select("draft-one");
      expectDraft(true);
      if (!comment) {
        fireEvent.click(send());
        expect(mockPiRpcSendInput).toHaveBeenCalledExactlyOnceWith(
          "draft-one",
          "Questionnaire answers:\n- Improvements (improvements):\n  - user selected: Readable axes [axes]\n  - user selected: Hover read-out [hover]",
          undefined,
          true,
          expect.any(String),
        );
      }
      fireEvent.click(screen.getByRole("button", { name: "Close draft-one" }));
      await waitFor(() => expect(mockPiRpcCloseSession).toHaveBeenCalledWith("draft-one"));
      if (comment) {
        const other = activePiPanel().getByLabelText(field);
        expect(other).toHaveValue("Other session");
        fireEvent.change(other, { target: { value: "" } });
        expect(other).toHaveValue("");
      }
      register("draft-one", 41);
      await select("draft-one");
      expectDraft(false);
    },
  );

  it("keeps only the last-viewed feed warm and removes it when displaced or closed", async () => {
    mockPiRpcStartSession
      .mockResolvedValueOnce(7)
      .mockResolvedValueOnce(8)
      .mockResolvedValueOnce(9);
    renderPiSessionPanel();
    const activeFeed = () => document.querySelector(".pi-session.active .pi-activity-feed");
    const open = async (count: number) => {
      launch("New Pi Harness Session");
      await waitFor(() => expect(sessionTabs()).toHaveLength(count));
    };
    await open(1);
    const firstFeed = activeFeed();
    expect(firstFeed).toBeVisible();
    await open(2);
    expect(firstFeed).toBeInTheDocument();
    expect(firstFeed).not.toBeVisible();

    fireEvent.click(sessionTabs()[0]);
    expect(activeFeed()).toBe(firstFeed);
    fireEvent.click(sessionTabs()[1]);
    const secondFeed = activeFeed();
    await open(3);
    expect(firstFeed).not.toBeInTheDocument();
    expect(secondFeed).toBeInTheDocument();
    expect(secondFeed).not.toBeVisible();
    expect(document.querySelectorAll(".pi-activity-feed")).toHaveLength(2);
    expect(document.querySelectorAll(".pi-panel-inactive")).toHaveLength(2);

    const secondTab = sessionTabs()[1];
    fireEvent.click(within(secondTab).getByRole("button", { name: /Close/ }));
    expect(secondFeed).not.toBeInTheDocument();
    expect(document.querySelectorAll(".pi-activity-feed")).toHaveLength(1);
  });

  it("keeps drafts isolated, clears a sent draft, and starts reopened sessions blank", async () => {
    mockPiRpcStartSession
      .mockResolvedValueOnce(7)
      .mockResolvedValueOnce(8)
      .mockResolvedValueOnce(9);
    renderPiSessionPanel();
    const open = async (count: number) => {
      launch("New Pi Harness Session");
      await waitFor(() => expect(sessionTabs()).toHaveLength(count));
      await waitFor(() => expect(getActivePiTextarea()).toHaveValue(""));
    };
    await open(1);
    fireEvent.change(getActivePiTextarea(), { target: { value: "session one draft" } });
    await open(2);
    fireEvent.change(getActivePiTextarea(), { target: { value: "send and clear me" } });
    fireEvent.click(getActiveSendButton());
    expect(getActivePiTextarea()).toHaveValue("");
    const first = sessionTabs()[0];
    fireEvent.click(first);
    expect(getActivePiTextarea()).toHaveValue("session one draft");
    fireEvent.click(within(first).getByRole("button", { name: /Close/ }));
    await waitFor(() => expect(sessionTabs()).toHaveLength(1));
    await open(2);
  });

  it.each([
    ["Initial Prompt", "set_model", ["set_session_name", "set_model"]],
    ["Resume Picker", "list_sessions", ["list_sessions"]],
    ["Selected Resume", "get_messages", ["get_state", "get_messages"]],
  ])("applies only the intended setup for %s", async (mode, marker, setup) => {
    renderPiSessionPanel();
    launch(`New Pi Session with ${mode}`);
    await waitFor(() => expect(sentTypes(mockPiRpcSendRaw)).toContain(marker));
    const sid = mockPiRpcStartSession.mock.calls[0][0];
    const sent = [
      ...sentTypes(mockPiRpcSendRawAndWaitForResponsePayload, sid),
      ...sentTypes(mockPiRpcSendRaw, sid),
    ];
    for (const type of setup) expect(sent).toContain(type);
    for (const type of [
      "set_model",
      "set_thinking_level",
      "list_sessions",
      "resume_session",
      "get_messages",
    ].filter((type) => !setup.includes(type)))
      expect(sent).not.toContain(type);
    if (mode === "Initial Prompt") {
      await waitFor(() =>
        expect(mockPiRpcSendInput).toHaveBeenCalledWith(sid, "Repair harness sync drift"),
      );
      const prompt = mockPiRpcSendInput.mock.invocationCallOrder[0];
      expect(mockPiRpcSendRawAndWaitForResponsePayload).toHaveBeenCalledWith(
        sid,
        JSON.stringify({ type: "set_session_name", name: "Harness sync repair" }),
        ["set_session_name"],
      );
      expect(mockPiRpcSendRawAndWaitForResponsePayload.mock.invocationCallOrder[0]).toBeLessThan(
        prompt,
      );
      expect(mockPiRpcSendRaw.mock.invocationCallOrder[0]).toBeLessThan(prompt);
      expect(openSessions().getByRole("tab", { name: /Harness sync repair/ })).toBeVisible();
      return;
    }
    expect(mockPiRpcSendInput).not.toHaveBeenCalled();
    if (mode === "Resume Picker") {
      expect(screen.getByTitle(/^Pi Harness · Pi \d+$/)).toBeVisible();
      return;
    }
    expect(mockPiRpcStartSession).toHaveBeenCalledWith(
      sid,
      undefined,
      expect.objectContaining({ sessionPath: "/tmp/session.jsonl" }),
    );
    expect(mockPiRpcLoadSessionActivity).toHaveBeenCalledWith("/tmp/session.jsonl");
    expect(mockPiRpcLoadSessionActivity.mock.invocationCallOrder[0]).toBeLessThan(
      mockPiRpcStartSession.mock.invocationCallOrder[0],
    );
  });

  it.each(["delayed", "failed"])(
    "blocks selected Resume input until %s preferences settle",
    async (kind) => {
      let release!: (value: PiRpcResponsePayload) => void;
      mockPiRpcSendRawAndWaitForResponsePayload.mockImplementationOnce(async (sessionId) =>
        kind === "failed"
          ? {
              sessionId,
              command: "get_state",
              data: null,
              success: false,
              error: "transport admission failed",
            }
          : new Promise((done) => {
              release = done;
            }),
      );
      const { store } = renderPiSessionPanel();
      launch("New Pi Session with Selected Resume");
      await waitFor(() => expect(mockPiRpcStartSession).toHaveBeenCalled());
      const sid = mockPiRpcStartSession.mock.calls[0][0];
      if (kind === "failed") {
        await waitFor(() =>
          expect(store.getState().piRpc.sessions[sid].error).toContain(
            "transport admission failed",
          ),
        );
        expect(ids(store)).toEqual([]);
        expect(mockPiRpcCloseSession).not.toHaveBeenCalled();
      } else {
        act(() => store.dispatch(piRpcSlice.actions.sessionConnected(sid)));
        const input = await waitForActivePiTextarea();
        expect(input).toBeDisabled();
        fireEvent.change(input, { target: { value: "must not send" } });
        fireEvent.keyDown(input, { key: "Enter" });
        await act(async () =>
          release({
            sessionId: sid,
            command: "get_state",
            success: true,
            data: { model: { provider: "fixture", id: "saved-B" }, thinkingLevel: "high" },
          }),
        );
        await waitFor(() =>
          expect(store.getState().piRpc.sessions[sid].isRestoringSession).toBe(false),
        );
      }
      expect(mockPiRpcSendInput).not.toHaveBeenCalled();
    },
  );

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
        launch("New Pi Session with Selected Resume");
        await waitForIds(store, "toEqual", [7]);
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
        await waitForIds(store, "toEqual", []);
      }
    },
  );

  it.each([
    ["name-only epic assistant", "Epic assistant · E0007 · garmin", undefined, true],
    ["compact epic assistant", "Epic assistant E0007 garmin", undefined, true],
    ["renamed saved epic", "CI widget", { workspaceRoot: "/ws", epicId: "E0007" }, false],
  ] as const)(
    "groups a selected %s Resume under its saved epic without task or rename",
    async (_kind, savedName, grouping, displayEpic) => {
      const store = selectedResumeStore();
      if (grouping)
        mockPiRpcLoadSessionActivity.mockResolvedValue({
          entries: [],
          sessionPath: "/tmp/session.jsonl",
          savedEpicGrouping: grouping,
        });
      renderPiSessionPanel(store, savedName);
      launch("New Pi Session with Selected Resume");
      await waitForIds(store, "toEqual", [7]);
      expect(screen.getByRole("heading", { name: "E0007" })).toBeVisible();
      expect(screen.queryByRole("heading", { name: /^(Other|E0005)$/ })).toBeNull();
      expectResumeWithoutAuthority(store, displayEpic ? { displayType: "epic" } : {});
    },
  );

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
      const store = selectedResumeStore([{ id: "T0321", path: taskPath }]);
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
      launch("New Pi Session with Selected Resume");
      await waitForIds(store, "toContain", 7);
      const rows = sessionTabs();
      const labels = rows.map((node) => node.textContent);
      const resumed = rows.find((node) => node.textContent?.includes(savedName))!;
      const bottom = resumed.parentElement!.querySelector(".pi-session-tab-subtitle");
      expect(bottom?.firstElementChild).toHaveClass("pi-session-tab-type-icon");
      expect(labels.some((label) => label?.includes("Task peer"))).toBe(true);
      expect(
        labels.findIndex((label) => label?.includes(savedName)) <
          labels.findIndex((label) => label?.includes("Task peer")),
      ).toBe(beforePeer);
      expectResumeWithoutAuthority(store);
    },
  );

  it("lists Resume choices only after each session listener is ready", async () => {
    mockPiRpcStartSession
      .mockResolvedValueOnce(7)
      .mockResolvedValueOnce(8)
      .mockResolvedValueOnce(9);
    const ready = new Map<string, () => void>();
    const deliver = new Map<string, () => void>();
    mockUsePiRpcEvents.mockImplementation((...args: unknown[]) => {
      const sid = args[0] as string;
      const setters = args[3] as {
        setResumeSessions: (
          sessions: { id: string; path: string; label: string; timestamp: string }[],
        ) => void;
      };
      if (args[5]) ready.set(sid, args[5] as () => void);
      deliver.set(sid, () =>
        setters.setResumeSessions([
          {
            id: sid,
            path: `/tmp/${sid}.jsonl`,
            label: `Resume for ${sid}`,
            timestamp: "2026-07-15T07:00:00Z",
          },
        ]),
      );
    });
    mockPiRpcSendRaw.mockImplementation(async (sid: string, json: string) => {
      if (JSON.parse(json).type === "list_sessions") deliver.get(sid)?.();
    });
    const lists = () =>
      mockPiRpcSendRaw.mock.calls
        .filter(([, json]) => JSON.parse(json).type === "list_sessions")
        .map(([sid]) => sid);
    renderPiSessionPanel();
    const open = async (count: number) => {
      launch("New Pi Session with Resume Picker");
      await waitFor(() => expect(ready.size).toBe(count));
      return [...ready.keys()][count - 1];
    };
    const closed = await open(1);
    fireEvent.click(screen.getByRole("button", { name: /^Close Pi \d+$/ }));
    await waitFor(() => expect(mockPiRpcCloseSession).toHaveBeenCalledWith(closed));
    await act(async () => ready.get(closed)?.());
    expect(lists()).toEqual([]);
    const first = await open(2);
    expect(lists()).toEqual([]);
    await act(async () => ready.get(first)?.());
    expect(await screen.findByText("Resume Session")).toBeVisible();
    expect(screen.getByText(`Resume for ${first}`)).toBeVisible();
    const second = await open(3);
    await act(async () => ready.get(second)?.());
    expect(await screen.findByText(`Resume for ${second}`)).toBeVisible();
    expect(screen.queryByText(`Resume for ${first}`)).toBeNull();
    fireEvent.click(sessionTabs()[0]);
    expect(await screen.findByText(`Resume for ${first}`)).toBeVisible();
    expect(screen.queryByText(`Resume for ${second}`)).toBeNull();
    expect(lists()).toEqual([first, second]);
  });

  it.each(["model", "thinking"])(
    "applies the saved default %s once to a new manual session",
    async (kind) => {
      const model = kind === "model";
      if (model)
        mockPiRpcGetAvailableModelsSnapshot.mockResolvedValueOnce({
          models: [{ provider: "openai", id: "gpt-5" }],
        });
      const store = createStore({
        uiPrefs: {
          defaultPiModel: model ? { provider: "openai", id: "gpt-5" } : null,
          defaultPiThinkingLevel: model ? null : "high",
        },
      });
      renderPiSessionPanel(store);
      launch("New Pi Harness Session");
      const wire = model
        ? { type: "set_model", provider: "openai", modelId: "gpt-5" }
        : { type: "set_thinking_level", level: "high" };
      await waitFor(() =>
        expect(mockPiRpcSendRaw).toHaveBeenCalledWith(
          expect.stringMatching(/^pi-session-/),
          JSON.stringify(wire),
        ),
      );
      expect(store.getState().uiPrefs.workspaceError).toBeNull();
    },
  );

  it("shows external rows by role, then selects a new manual session after them", async () => {
    mockPiRpcStartSession.mockResolvedValueOnce(13);
    const { store } = renderPiSessionPanel();
    registerRows(store);
    const task = await openSessions().findByRole("tab", { name: new RegExp(taskRow.label) });
    expect(task).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByText("No AI session open")).toBeNull();
    expect(mockPiRpcStartSession).not.toHaveBeenCalled();
    launch("New Pi Harness Session");
    await waitForIds(store, "toEqual", [11, 12, 13]);
    const tabs = sessionTabs();
    expect(
      tabs.map((tab) => tab.getAttribute("title")?.replace("Pi Harness · ", "")).slice(0, 2),
    ).toEqual([creatorRow.label, taskRow.label]);
    expect(tabs[2]).toHaveAttribute("title", expect.stringMatching(/^Pi Harness · Pi \d+$/));
    expect(tabs[2]).toHaveAttribute("aria-selected", "true");
    expect(live(store)).toBe(13);
  });

  it.each([false, true])(
    "selects a Sidebar row and keeps a visible rail only when Cockpit is open (%s)",
    async (visible) => {
      const store = createStore({
        uiPrefs: { activeCockpitRailPanel: "trace", cockpitVisible: visible },
      });
      renderPiSessionPanel(store);
      registerRows(store);
      const row = await openSessions().findByRole("tab", { name: new RegExp(creatorRow.label) });
      fireEvent.click(row);
      await waitFor(() => expect(row).toHaveAttribute("aria-selected", "true"));
      expect(live(store)).toBe(12);
      expect(store.getState().uiPrefs).toMatchObject({
        cockpitVisible: true,
        activeCockpitRailPanel: visible ? "trace" : "session",
      });
      expect(store.getState().tabs.activeTabId).toBe(LIVE_COCKPIT_TAB_ID);
    },
  );

  it.each([
    [
      "guided Create task",
      {
        cockpitSessionId: 13,
        rpcSessionId: "guided-create-task-20260615-161900Z",
        label: "Create task · Friction scan · E0007",
      },
    ],
    [
      "Kanban Resume task",
      {
        cockpitSessionId: 12,
        rpcSessionId: "kanban-task-workflow-20260616-090605-resume-2",
        label: "T0249 kanban-start-pi-tab-focus",
        context: {
          runId: "workflow-20260616-090605",
          epicId: "E0007",
          taskId: "T0249",
          taskSlug: "kanban-start-pi-tab-focus",
          taskPath: "/ws/epics/E0007-repohub-gui/T0249-kanban-start-pi-tab-focus",
        },
      },
    ],
    [
      "generic Pi",
      {
        cockpitSessionId: 12,
        rpcSessionId: "kanban-task-workflow-20260607-120005",
        label: "T0184 another-kanban-task",
      },
    ],
  ] as const)(
    "keeps %s in the background until explicit live selection",
    async (_kind, registration) => {
      const { store } = renderPiSessionPanel();
      registerRows(store, [taskRow]);
      const existing = await openSessions().findByRole("tab", { name: new RegExp(taskRow.label) });
      fireEvent.click(existing);
      act(() => store.dispatch(piRpcSessionRegistered(structuredClone(registration))));
      const added = await openSessions().findByRole("tab", {
        name: (name) => name.includes(registration.label),
      });
      expect(existing).toHaveAttribute("aria-selected", "true");
      expect(added).toHaveAttribute("aria-selected", "false");
      act(() => store.dispatch(userLiveSessionChanged(registration.cockpitSessionId)));
      expect(added).toHaveAttribute("aria-selected", "true");
      expect(existing).toHaveAttribute("aria-selected", "false");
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

  it.each(["manual", "external Kanban", "failed"])(
    "handles a %s /name command through persisted state",
    async (kind) => {
      const promptSpy = vi.spyOn(window, "prompt");
      const { store } = renderPiSessionPanel();
      const external = kind === "external Kanban";
      if (external) registerRows(store, [taskRow]);
      else launch("New Pi Harness Session");
      const cockpitId = external ? 11 : 7;
      const input = await waitForActivePiTextarea();
      if (kind === "failed")
        mockPiRpcSendRawAndWaitForResponsePayload.mockResolvedValueOnce({
          sessionId: "s1",
          command: "set_session_name",
          data: { error: "rename denied" },
          success: false,
        });
      const label = () => store.getState().harness.piRpcSessionLabelByCockpitId[cockpitId];
      const before = label();
      const name = kind === "failed" ? "RejectedName" : "Operator label";
      fireEvent.change(input, { target: { value: `/name ${name}` } });
      fireEvent.keyDown(input, { key: "Enter" });
      if (kind === "failed") {
        await waitFor(() =>
          expect(
            Object.values(store.getState().piRpc.sessions).some(
              (session) =>
                session.status === "error" && String(session.error).includes("rename denied"),
            ),
          ).toBe(true),
        );
        expect(screen.queryByText(name)).toBeNull();
        expect(label()).toBe(before);
        return;
      }
      await waitFor(() => expect(screen.getByText(name)).toBeVisible());
      expect(mockPiRpcSendRawAndWaitForResponsePayload).toHaveBeenCalledWith(
        external ? taskRow.rpcSessionId : expect.any(String),
        expect.stringContaining(`"type":"set_session_name","name":"${name}"`),
        ["set_session_name"],
      );
      expect(label()).toBe(name);
      expect(promptSpy).not.toHaveBeenCalled();
    },
  );

  it("clears Pi RPC and cockpit Redux state when a Pi tab is closed", async () => {
    const { store } = renderPiSessionPanel();
    launch("New Pi Harness Session");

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

  it.each(["Model", "Thinking"])(
    "applies one explicit %s override instead of the saved default",
    async (kind) => {
      const model = kind === "Model";
      if (model)
        mockPiRpcGetAvailableModelsSnapshot.mockResolvedValueOnce({
          models: [{ provider: "anthropic", id: "claude-sonnet-4-20250514" }],
        });
      const store = createStore({
        uiPrefs: {
          defaultPiModel: model ? { provider: "openai", id: "gpt-4" } : null,
          defaultPiThinkingLevel: model ? null : "low",
        },
      });
      renderPiSessionPanel(store);
      launch(`New Pi Session with ${kind} Override`);
      const expected = model
        ? { type: "set_model", provider: "openai", modelId: "gpt-5" }
        : { type: "set_thinking_level", level: "high" };
      await waitFor(() =>
        expect(mockPiRpcSendRaw).toHaveBeenCalledWith(
          expect.stringMatching(/^pi-session-/),
          JSON.stringify(expected),
        ),
      );
      expect(sentTypes(mockPiRpcSendRaw).filter((type) => type === expected.type)).toHaveLength(1);
      expect(store.getState().uiPrefs.workspaceError).toBeNull();
    },
  );

  it.each([
    ["Model", "Connection lost", "Model override could not be applied"],
    ["Thinking", "Unsupported level", "Pi thinking override high could not be applied"],
  ])("leaves the session open after %s override fails", async (kind, error, warning) => {
    mockPiRpcSendRaw.mockRejectedValueOnce(new Error(error));
    const { store } = renderPiSessionPanel();
    launch(`New Pi Session with ${kind} Override`);
    await waitFor(() => expect(store.getState().uiPrefs.workspaceError).toContain(warning));
    expect(await openSessions().findByRole("tab")).toBeVisible();
    expect(ids(store)).toEqual([7]);
    expect(mockPiRpcCloseSession).not.toHaveBeenCalled();
  });
});
