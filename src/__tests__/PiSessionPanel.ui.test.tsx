import { useState } from "react";
import { assert, describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { installResizeObserverMock, makeWorkspaceSummary, renderWithProviders } from "./test-utils";
import { createTestStore } from "./factories/store";
import { makeEpicSummary } from "./factories/epic";
import { savePinnedSessions } from "../features/session-launch/adapters/pinnedSessionsStorage";
import {
  PiSessionHarnessDock,
  PiSessionShellProvider,
  PiSessionsSidebarPane,
} from "../surfaces/PiSessionPanel";
import { usePiSessionShell } from "../features/session-launch/hooks/usePiSessionShell";
import {
  harnessSlice,
  piRpcSessionRegistered,
  userLiveSessionChanged,
} from "../store/slices/harnessSlice";
import { workspaceSlice } from "../features/workspace/state/workspaceSlice";
import { piRpcSlice } from "../features/session-interaction/state/piRpcSlice";
import { handlePiRpcResponse } from "../features/session-events/application/response";
import { createSessionFacts } from "../features/session-events/events/factsAdapter";
import type { usePiRpcEvents } from "../hooks/usePiRpcEvents";
import type * as PiRpc from "../services/piRpc";

const {
  mockPiRpcStartSession,
  mockPiRpcCloseSession,
  mockPiRpcSendRaw,
  mockPiRpcSendRawAndWaitForResponsePayload,
  mockPiRpcSendInput,
  mockPiRpcLoadSessionActivity,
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
  piRpcResolveSessionPath: vi.fn(async () => null),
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
  piRpcGetAvailableModelsSnapshot: vi.fn(async () => ({ models: [] })),
  piRpcGetSettingsSnapshot: vi.fn(async () => ({ settings: {} })),
}));

vi.mock("../hooks/usePiRpcEvents", () => ({
  usePiRpcEvents: mockUsePiRpcEvents,
}));

vi.mock("../services/devBridgeEvents", () => ({
  onDevBridgeCommand: vi.fn(() => Promise.resolve(() => undefined)),
}));

const path = "/tmp/session.jsonl";
const plain = "New Pi Harness Session";
const picker = "New Pi Session with Resume Picker";
const resume = "New Pi Session with Selected Resume";

function createStore() {
  const store = createTestStore();
  store.dispatch(workspaceSlice.actions.workspaceLoaded(makeWorkspaceSummary({ root: "/ws" })));
  return store;
}

function PanelHarness() {
  const [showSessionRail, setShowSessionRail] = useState(true);
  const { canOpenPiSession, openPiSession } = usePiSessionShell();
  return (
    <>
      <button
        title={plain}
        disabled={!canOpenPiSession}
        onClick={() => openPiSession({ showCockpit: true })}
      />
      <button
        title={picker}
        onClick={() => openPiSession({ showCockpit: true, openResumePicker: true })}
      />
      <button
        title={resume}
        onClick={() =>
          openPiSession({
            showCockpit: true,
            resumeSession: { id: "prev", path, label: "Previous session", timestamp: "" },
          })
        }
      />
      <PiSessionsSidebarPane />
      <button onClick={() => setShowSessionRail(false)}>General rail</button>
      <button onClick={() => setShowSessionRail(true)}>Session rail</button>
      {showSessionRail ? <PiSessionHarnessDock /> : <section>General cockpit content</section>}
    </>
  );
}

function renderPiSessionPanel(store = createStore()) {
  return {
    ...renderWithProviders(
      <PiSessionShellProvider>
        <PanelHarness />
      </PiSessionShellProvider>,
      { store },
    ),
    store,
  };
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

function rpcOf(store: ReturnType<typeof createStore>, sessionId: string) {
  return store.getState().piRpc.sessions[sessionId];
}

function rpcIdOf(store: ReturnType<typeof createStore>, cockpitSessionId: number) {
  return store.getState().harness.piRpcSessionIdByCockpitId[cockpitSessionId];
}

async function waitForIds(
  store: ReturnType<typeof createStore>,
  match: "toEqual" | "toContain",
  expected: unknown,
) {
  await waitFor(() => expect(ids(store))[match](expected));
}

describe("AI session panel presentation and mounted lifetimes", () => {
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
    mockUsePiRpcEvents.mockImplementation((...args) => {
      const onResponseListenerReady = args[5];
      onResponseListenerReady?.();
    });
  });

  it("shows the launch and dock empty states before a workspace is selected", () => {
    renderPiSessionPanel(createTestStore());
    expect(screen.getByTitle(plain)).toBeDisabled();
    expect(screen.getByText("No AI session open")).toBeVisible();
    expect(
      openSessions().getByText("Open a workspace before starting a Pi Harness session."),
    ).toBeVisible();
  });

  it("renders epic headings with slug, ID fallback and Other; an unavailable pin can still be removed", async () => {
    const store = createStore();
    store.dispatch(
      workspaceSlice.actions.workspaceLoaded(
        makeWorkspaceSummary({
          root: "/ws",
          epics: [makeEpicSummary({ id: "E0005", slug: "smoke" })],
        }),
      ),
    );
    savePinnedSessions(
      "/ws",
      [undefined, "E0009", "E0005"].map((epicId, index) => ({
        path: `/history/pin-${index}.jsonl`,
        label: `Saved ${index}`,
        kind: "ordinary",
        epicId,
      })),
    );
    renderPiSessionPanel(store);
    fireEvent.click(screen.getByRole("tab", { name: "Pinned" }));
    const pane = within(screen.getByRole("tabpanel", { name: "Pinned" }));
    expect(pane.getAllByRole("heading").map((heading) => heading.textContent)).toEqual([
      "E0005 · smoke",
      "E0009",
      "Other",
    ]);
    const missing = await pane.findByRole("button", {
      name: "Saved 0",
      description: "Session file unavailable",
    });
    expect(missing).toBeDisabled();
    fireEvent.click(pane.getByRole("button", { name: "Unpin Saved 0" }));
    expect(missing).not.toBeInTheDocument();
    act(() =>
      store.dispatch(
        workspaceSlice.actions.workspaceLoaded(makeWorkspaceSummary({ root: "/different" })),
      ),
    );
    expect(mockPiRpcStartSession).not.toHaveBeenCalled();
  });

  it("projects row status from session facts and does not hide an error on disconnect", async () => {
    const { store } = renderPiSessionPanel();
    registerRows(store, [taskRow]);
    const sid = taskRow.rpcSessionId;
    const actions = piRpcSlice.actions;
    act(() => {
      store.dispatch(actions.sessionConnecting(sid));
    });
    const textarea = await waitForActivePiTextarea();
    const tab = openSessions().getByRole("tab", { selected: true });
    const statusText = () => document.querySelector(".pi-session.active .pi-status-text");
    const failure = actions.sessionError({ sessionId: sid, message: "failure" });
    const endedNotice = "Session ended. Use Resume existing session.";
    for (const [action, label, placeholder] of [
      [null, "connecting", "Connecting..."],
      [failure, "error", "Connecting..."],
      [actions.sessionConnected(sid), "idle", "Type a message for pi..."],
      [actions.turnRunning(sid), "running", "Enter to queue · Option+Enter to steer"],
      [actions.turnIdle(sid), "idle", "Type a message for pi..."],
      [failure, "error", "Type a message for pi..."],
      [actions.sessionDisconnected(sid), "ended", endedNotice],
      [failure, "ended", endedNotice],
      [actions.sessionConnecting(sid), "connecting", "Connecting..."],
    ] as const) {
      if (action) act(() => store.dispatch(action));
      expect(tab).toHaveAccessibleName(new RegExp(label + "$"));
      if (label !== "idle") expect(statusText()).toHaveTextContent(label);
      expect(textarea).toHaveAttribute("placeholder", placeholder);
      if (label === "ended")
        expect(document.querySelector(".pi-error-banner")).toHaveTextContent("failure");
    }
  });

  it("says an ended conversation continues in another tab only while that tab holds it", async () => {
    const { store } = renderPiSessionPanel();
    registerRows(store, [taskRow]);
    const ended = taskRow.rpcSessionId;
    const actions = piRpcSlice.actions;
    const sessionPath = "/fixture/worker.jsonl";
    const open = (sessionId: string) => {
      store.dispatch(actions.sessionConnecting(sessionId));
      store.dispatch(actions.sessionPathUpdated({ sessionId, sessionPath }));
      store.dispatch(actions.sessionConnected(sessionId));
    };
    act(() => open(ended));
    const textarea = await waitForActivePiTextarea();
    act(() => {
      store.dispatch(actions.sessionDisconnected(ended));
    });
    const wayBack = "Session ended. Use Resume existing session.";
    const elsewhere = "Session ended. It continues in another tab.";
    expect(textarea).toHaveAttribute("placeholder", wayBack);

    act(() => {
      open("resumed");
      store.dispatch(
        piRpcSessionRegistered({ cockpitSessionId: 99, rpcSessionId: "resumed", label: "Resumed" }),
      );
    });
    expect(textarea).toHaveAttribute("placeholder", elsewhere);

    act(() => {
      store.dispatch(actions.sessionDisconnected("resumed"));
    });
    expect(textarea).toHaveAttribute("placeholder", wayBack);

    act(() => open("resumed"));
    expect(textarea).toHaveAttribute("placeholder", elsewhere);
    act(() => {
      store.dispatch(harnessSlice.actions.piRpcSessionUnregistered(99));
    });
    expect(textarea).toHaveAttribute("placeholder", wayBack);
  });

  it("disables the composer while selected history is restoring", async () => {
    const { store } = renderPiSessionPanel();
    registerRows(store, [taskRow]);
    const sid = taskRow.rpcSessionId;
    const actions = piRpcSlice.actions;
    act(() => {
      store.dispatch(actions.sessionConnecting(sid));
      store.dispatch(actions.sessionRestorationStarted(sid));
      store.dispatch(actions.sessionConnected(sid));
    });
    const input = await waitForActivePiTextarea();
    expect(input).toBeDisabled();
    fireEvent.change(input, { target: { value: "must not send" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(mockPiRpcSendInput).not.toHaveBeenCalled();
    act(() => store.dispatch(actions.sessionRestorationCompleted(sid)));
    expect(input).toBeEnabled();
  });

  it("cancels the mounted provider's launch when its view unmounts before startup settles", async () => {
    let complete!: (cockpitId: number) => void;
    mockPiRpcStartSession.mockReturnValueOnce(
      new Promise((resolve) => {
        complete = resolve;
      }),
    );
    const { unmount, store } = renderPiSessionPanel();
    launch(picker);
    unmount();
    await act(async () => complete(7));
    expect(store.getState().harness).toMatchObject({
      piRpcSessionIds: [],
      liveCockpitSessionId: null,
    });
    expect(mockPiRpcSendRaw).not.toHaveBeenCalled();
    expect(mockPiRpcSendRawAndWaitForResponsePayload).not.toHaveBeenCalled();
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
    launch(plain);
    await waitForActivePiTextarea();
    write(long, 2, 8, "backward");
    launch(plain);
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
    launch(plain);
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
    const identity = rpcOf(store, sessionId).activityLog[0];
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
      rpcOf(store, sessionId).pendingInputId,
    );
    expect(getActivePiTextarea()).toHaveValue("Unrelated draft");
    const lastEntry = rpcOf(store, sessionId).activityLog.at(-1);
    assert(lastEntry?.type === "user-input", "Expected the sent answer to be logged as user input");
    expect(lastEntry.imageCount).toBe(1);
    expect(rpcOf(store, sessionId).activityLog[0]).toEqual(identity);
    act(() => store.dispatch(piRpcSlice.actions.turnAborted(sessionId)));
    fireEvent.change(getActivePiTextarea(), { target: { value: "Retained follow-up" } });
    const firstState = rpcOf(store, sessionId);
    launch(plain);
    await waitFor(() => expect(sessionTabs()).toHaveLength(2));
    expect(getActivePiTextarea()).toHaveValue("");
    fireEvent.click(sessionTabs()[0]);
    expect(getActivePiTextarea()).toHaveValue("Retained follow-up");
    expect(rpcOf(store, sessionId)).toEqual(firstState);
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
      launch(plain);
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
      launch(plain);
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

  it.each(["Saved investigation", "", "unavailable"])(
    "preserves selected resume identity and projects confirmed state: %s",
    async (scenario) => {
      let savedName = scenario === "unavailable" ? "Private saved name" : scenario;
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
          success: true,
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
        launch(resume);
        await waitForIds(store, "toEqual", [7]);
        const sid = rpcIdOf(store, 7);
        await waitFor(() => expect(readyById.has(sid)).toBe(true));
        expect(writes).toEqual(scenario !== "" ? [] : [savedName]);
        await act(async () => readyById.get(sid)?.());
        await waitFor(() =>
          expect(mockPiRpcSendRaw).toHaveBeenCalledWith(
            sid,
            JSON.stringify({ type: "get_messages" }),
          ),
        );
        const shown = () => store.getState().harness.piRpcSessionLabelByCockpitId[7];
        expect(writes).toEqual(scenario === "" ? [savedName] : []);
        if (scenario === "unavailable") {
          expect(savedName).toBe("Private saved name");
          expect(shown()).toMatch(/^Pi \d+$/);
        } else {
          await waitFor(() => expect(shown()).toBe(savedName));
          expect(openSessions().getByRole("tab", { name: new RegExp(savedName) })).toBeDefined();
          expect(savedName).toMatch(scenario === "" ? /^Pi \d+$/ : /^Saved investigation$/);
        }
        fireEvent.click(screen.getByTitle(/^Close /));
        await waitForIds(store, "toEqual", []);
      }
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
      launch(picker);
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
      if (external) {
        registerRows(store, [taskRow]);
        act(() => {
          store.dispatch(piRpcSlice.actions.sessionConnecting(taskRow.rpcSessionId));
          store.dispatch(piRpcSlice.actions.sessionConnected(taskRow.rpcSessionId));
        });
      } else launch(plain);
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
});
