import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PiHarnessPanel } from "../features/session-interaction/ui/PiHarnessPanel";
import type { PiRpcEventSetters } from "../hooks/usePiRpcEvents";
import * as rpc from "../services/piRpc";
import {
  activityLoaded,
  sessionStatusSnapshotUpdated,
  textReceived,
  turnIdle,
  watcherWaitingChanged,
} from "../features/session-interaction/state/piRpcSlice";
import { createEmptyQuestionnaireDraft } from "../features/session-interaction/domain/questionnaire";
import { interactionProtocolKey } from "../features/session-interaction/domain/openQuestionnaire";
import type { PiRpcActivityEntry } from "../shared/piActivity";
import { piRpcComposerInput } from "../services/piRpcComposerInput";
import { createTestStore } from "./factories/index";
import { flushAnimationFrames, installResizeObserverMock, renderWithProviders } from "./test-utils";

const mockUsePiRpcEvents = vi.hoisted(() =>
  vi.fn<(...args: Parameters<typeof import("../hooks/usePiRpcEvents").usePiRpcEvents>) => void>(),
);
vi.mock("../hooks/usePiRpcEvents", () => ({ usePiRpcEvents: mockUsePiRpcEvents }));
vi.mock("../services/piRpcComposerInput", () => ({ piRpcComposerInput: vi.fn(async () => null) }));
vi.mock("../services/piRpc", () => ({
  piRpcGetAvailableThinkingLevels: vi.fn(async () => ({ levels: ["off", "high"] })),
  piRpcSendInput: vi.fn(async () => {}),
  piRpcSendAbort: vi.fn(async () => {}),
  piRpcSendRaw: vi.fn(async () => {}),
  piRpcSetSessionThinkingLevel: async (id: string, level: string) =>
    rpc.piRpcSendRaw(id, JSON.stringify({ type: "set_thinking_level", level })),
  piRpcLoadSessionActivity: vi.fn(async (path: string) => ({ sessionPath: path, entries: [] })),
}));
const mockSendInput = vi.mocked(rpc.piRpcSendInput);
const mockSendRaw = vi.mocked(rpc.piRpcSendRaw);
const mockSendAbort = vi.mocked(rpc.piRpcSendAbort);
const mockComposerInput = vi.mocked(piRpcComposerInput);
const STARTED_FORM = [
  "```json",
  JSON.stringify({
    type: "pivan-questionnaire",
    title: "Clarify",
    questions: [
      { id: "scope", label: "Scope", prompt: "Which?", options: [{ value: "a", label: "A" }] },
    ],
  }),
  "```",
].join("\n");
const setters = (): PiRpcEventSetters => mockUsePiRpcEvents.mock.lastCall![3];
beforeEach(() => {
  vi.clearAllMocks();
  installResizeObserverMock();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function createPanelStore({
  isRunning = false,
  isConnected = true,
  currentModel,
  currentThinkingLevel,
}: {
  isRunning?: boolean;
  isConnected?: boolean;
  currentModel?: string;
  currentThinkingLevel?: string;
} = {}) {
  return createTestStore({
    piRpc: {
      sessions: {
        s1: {
          sessionId: "s1",
          isConnected,
          isRunning,
          status: isRunning ? "running" : "idle",
          currentModel,
          currentThinkingLevel,
          activityLog: [],
          activeQuestion: null,
          error: null,
        },
      },
    },
  });
}
function renderPanel(opts?: Parameters<typeof createPanelStore>[0]) {
  return renderWithProviders(<PiHarnessPanel sessionId="s1" />, { store: createPanelStore(opts) });
}
const input = () => screen.getByRole<HTMLTextAreaElement>("textbox");
const bridgeSend = (text: string) => {
  const event = new CustomEvent("pivan-dev-bridge-send-pi-input", {
    cancelable: true,
    detail: { sessionId: "s1", text },
  });
  return !window.dispatchEvent(event);
};
const feed = () => document.querySelector<HTMLDivElement>(".pi-activity-feed")!;

it("does not render a hidden session’s feed or controls until activation", () => {
  const { rerender } = renderWithProviders(<PiHarnessPanel sessionId="s1" isActive={false} />, {
    store: createPanelStore({ isRunning: true }),
  });
  expect(feed()).toBeNull();
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.getByText("Inactive AI session paused")).toBeInTheDocument();
  rerender(<PiHarnessPanel sessionId="s1" />);
  expect(feed()).toBeVisible();
  expect(input()).toBeVisible();
});

it("takes dev-bridge input only once the session is connected", () => {
  const disconnected = renderPanel({ isConnected: false });
  expect(bridgeSend("/name Early")).toBe(false);
  disconnected.unmount();
  renderPanel();
  expect(bridgeSend("/name Ready")).toBe(true);
});

it("restores a caret without stealing unrelated focus or overriding later edits", () => {
  const store = createPanelStore();
  const panel = (active: boolean) => (
    <>
      <button>Other surface</button>
      <PiHarnessPanel sessionId="s1" isActive={active} draftText="draft text" />
    </>
  );
  const { rerender } = renderWithProviders(panel(true), { store });
  const input = document.querySelector("textarea")!;
  input.focus();
  input.setSelectionRange(2, 2);
  fireEvent.select(input);
  rerender(panel(false));
  const other = screen.getByRole("button", { name: "Other surface" });
  other.focus();
  rerender(panel(true));
  const restored = document.querySelector("textarea")!;
  expect(document.activeElement).toBe(other);
  expect([restored.selectionStart, restored.selectionEnd]).toEqual([2, 2]);
  restored.setSelectionRange(5, 5);
  fireEvent.select(restored);
  rerender(panel(true));
  expect([restored.selectionStart, restored.selectionEnd]).toEqual([5, 5]);
});

it("clamps an inactive draft selection and forgets it after clearing", () => {
  const store = createPanelStore();
  const panel = (active: boolean, draft: string) => (
    <PiHarnessPanel sessionId="s1" isActive={active} draftText={draft} />
  );
  const { rerender } = renderWithProviders(panel(true, "long draft"), { store });
  const input = document.querySelector("textarea")!;
  input.focus();
  input.setSelectionRange(4, 9, "backward");
  fireEvent.select(input);
  rerender(panel(false, "long draft"));
  rerender(panel(false, "short"));
  rerender(panel(true, "short"));
  const restored = document.querySelector("textarea")!;
  expect([restored.selectionStart, restored.selectionEnd, restored.selectionDirection]).toEqual([
    4,
    5,
    "backward",
  ]);
  rerender(panel(false, "short"));
  rerender(panel(false, ""));
  rerender(panel(false, "new draft"));
  rerender(panel(true, "new draft"));
  expect(document.querySelector("textarea")!.selectionStart).toBe(0);
});

describe("compose and send", () => {
  it("uses the latest parent draft handler without rebuilding Pi RPC setters", () => {
    const store = createPanelStore();
    const firstDraftHandler = vi.fn();
    const secondDraftHandler = vi.fn();
    const { rerender } = renderWithProviders(
      <PiHarnessPanel sessionId="s1" draftText="" onDraftTextChange={firstDraftHandler} />,
      { store },
    );
    const firstSetters = setters();

    rerender(<PiHarnessPanel sessionId="s1" draftText="" onDraftTextChange={secondDraftHandler} />);
    const textarea = input();
    fireEvent.change(textarea, { target: { value: "kept outside listeners" } });
    const secondSetters = setters();

    expect(secondSetters).toBe(firstSetters);
    expect(firstDraftHandler).not.toHaveBeenCalled();
    expect(secondDraftHandler).toHaveBeenCalledWith("kept outside listeners");
  });

  it("recalls the last sent message with ArrowUp for edit and resend", () => {
    const { store } = renderPanel();
    const textarea = input();

    fireEvent.change(textarea, { target: { value: "repeat this" } });
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(textarea.value).toBe("");

    act(() => {
      store.dispatch(turnIdle("s1"));
    });
    fireEvent.keyDown(textarea, { key: "ArrowUp" });
    expect(textarea.value).toBe("repeat this");

    fireEvent.change(textarea, { target: { value: "repeat this again" } });
    fireEvent.keyDown(textarea, { key: "Enter" });

    expect(mockSendInput).toHaveBeenNthCalledWith(
      1,
      "s1",
      "repeat this",
      undefined,
      true,
      expect.any(String),
    );
    expect(mockSendInput).toHaveBeenNthCalledWith(
      2,
      "s1",
      "repeat this again",
      undefined,
      true,
      expect.any(String),
    );
    expect(textarea.value).toBe("");
  });

  it("recalls context-derived prompt history after panel remount", () => {
    const store = createPanelStore();
    const firstRender = renderWithProviders(<PiHarnessPanel sessionId="s1" />, { store });

    act(() => {
      store.dispatch(
        activityLoaded({
          sessionId: "s1",
          entries: [
            { type: "user-input", text: "first context prompt", ts: 1 },
            { type: "text", delta: "assistant reply", ts: 2 },
            { type: "user-input", text: "second context prompt", ts: 3 },
          ],
        }),
      );
    });

    let textarea = input();
    fireEvent.keyDown(textarea, { key: "ArrowUp" });
    expect(textarea.value).toBe("second context prompt");
    fireEvent.keyDown(textarea, { key: "ArrowUp" });
    expect(textarea.value).toBe("first context prompt");

    firstRender.unmount();
    renderWithProviders(<PiHarnessPanel sessionId="s1" />, { store });
    textarea = input();
    fireEvent.keyDown(textarea, { key: "ArrowUp" });
    expect(textarea.value).toBe("second context prompt");
  });

  it("clears entry text on Ctrl+C when no selection or running turn exists", () => {
    renderPanel();
    const textarea = input();
    fireEvent.change(textarea, { target: { value: "draft prompt" } });
    textarea.selectionStart = 0;
    textarea.selectionEnd = 0;

    fireEvent.keyDown(textarea, { key: "c", ctrlKey: true });

    expect(textarea.value).toBe("");
    expect(mockSendAbort).not.toHaveBeenCalled();
  });

  it("preserves Ctrl+C copy behavior when textarea text is selected", () => {
    renderPanel();
    const textarea = input();
    fireEvent.change(textarea, { target: { value: "selected prompt" } });
    textarea.selectionStart = 0;
    textarea.selectionEnd = 8;

    fireEvent.keyDown(textarea, { key: "c", ctrlKey: true });

    expect(textarea.value).toBe("selected prompt");
    expect(mockSendAbort).not.toHaveBeenCalled();
  });

  it("uses Ctrl+C as interrupt while a turn is running", () => {
    const { store } = renderPanel({ isRunning: true });
    const textarea = input();

    fireEvent.keyDown(textarea, { key: "c", ctrlKey: true });

    expect(mockSendAbort).toHaveBeenCalledWith("s1");
    expect(store.getState().piRpc.sessions.s1.isRunning).toBe(false);
  });

  it("sizes a restored draft on mount and unchanged-text reactivation", () => {
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.matches(".pi-panel") ? 240 : 0;
    });
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(84);
    const draftText = "one\ntwo\nthree";
    const { rerender } = renderWithProviders(
      <PiHarnessPanel sessionId="s1" draftText={draftText} />,
    );
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).style.height).toBe("84px");
    for (let i = 0; i < 2; i++) {
      rerender(<PiHarnessPanel sessionId="s1" draftText={draftText} isActive={false} />);
      expect(screen.queryByRole("textbox")).toBeNull();
      rerender(<PiHarnessPanel sessionId="s1" draftText={draftText} />);
      const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
      expect(textarea.value).toBe(draftText);
      expect(textarea.style.height).toBe("84px");
      expect(textarea.style.overflowY).toBe("hidden");
    }
  });

  it("recovers from hidden geometry, responds to panel size, and shrinks on clear", async () => {
    const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(0);
    const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(0);
    const content = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(300);
    const observers = installResizeObserverMock();
    const { rerender, unmount } = renderWithProviders(
      <PiHarnessPanel sessionId="s1" draftText="long wrapped draft" />,
    );
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
    expect(textarea.style.height).toBe("");
    height.mockImplementation(function (this: HTMLElement) {
      return this.matches(".pi-panel") ? 240 : 0;
    });
    width.mockReturnValue(400);
    await observers.triggerResize();
    expect(textarea.style.height).toBe("120px");
    expect(textarea.style.overflowY).toBe("auto");
    height.mockImplementation(function (this: HTMLElement) {
      return this.matches(".pi-panel") ? 800 : 0;
    });
    width.mockReturnValue(600);
    await observers.triggerResize();
    expect(textarea.style.height).toBe("300px");
    expect(textarea.style.overflowY).toBe("hidden");
    content.mockReturnValue(20);
    rerender(<PiHarnessPanel sessionId="s1" draftText="" />);
    expect(textarea.style.height).toBe("32px");
    expect(textarea.style.overflowY).toBe("hidden");
    unmount();
  });

  it("includes textarea borders so uncapped multiline content needs no scrolling", () => {
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.matches(".pi-panel") ? 240 : 30;
    });
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(32);
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(84);
    renderWithProviders(<PiHarnessPanel sessionId="s1" draftText="one\ntwo\nthree" />);
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
    expect(textarea.style.height).toBe("86px");
    expect(textarea.style.overflowY).toBe("hidden");
  });

  it("grows multiline input up to half of the Pi Harness height", () => {
    renderPanel();
    const panel = document.querySelector(".pi-panel") as HTMLDivElement;
    const textarea = input();
    Object.defineProperty(panel, "clientHeight", { value: 240, configurable: true });
    Object.defineProperty(panel, "clientWidth", { value: 400, configurable: true });
    Object.defineProperty(textarea, "scrollHeight", { value: 300, configurable: true });

    fireEvent.change(textarea, { target: { value: "one\ntwo\nthree\nfour\nfive" } });

    expect(textarea.style.height).toBe("120px");
    expect(textarea.style.overflowY).toBe("auto");
  });

  it.each(["button", "keyboard"])(
    "resumes follow from scrollback on valid %s prompt send",
    async (method) => {
      const { store } = renderPanel();
      const viewport = feed();
      Object.defineProperties(viewport, {
        scrollHeight: { value: 1600, configurable: true },
        clientHeight: { value: 500 },
      });
      await act(async () => {
        await flushAnimationFrames();
      });
      fireEvent.wheel(viewport, { deltaY: -20 });
      viewport.scrollTop = 300;
      fireEvent.scroll(viewport);
      const input = document.querySelector("textarea")!;
      fireEvent.change(input, { target: { value: "continue" } });
      if (method === "keyboard") fireEvent.keyDown(input, { key: "Enter" });
      else fireEvent.click(screen.getByRole("button", { name: "Send" }));
      await act(async () => {
        await flushAnimationFrames();
      });
      expect(mockSendInput).toHaveBeenCalledTimes(1);
      expect(viewport.scrollTop).toBe(1100);
      Object.defineProperty(viewport, "scrollHeight", { value: 1800, configurable: true });
      act(() => {
        store.dispatch(textReceived({ sessionId: "s1", delta: "new output" }));
      });
      await act(async () => {
        await flushAnimationFrames();
      });
      expect(viewport.scrollTop).toBe(1300);
    },
  );

  it("requests non-thinking display configuration when connected", () => {
    renderPanel();

    expect(mockSendRaw).toHaveBeenCalledWith("s1", JSON.stringify({ type: "get_settings" }));
  });

  it("opens the dedicated supported picker and sends only a live thinking command", async () => {
    renderPanel({ currentThinkingLevel: "high", currentModel: "p/model" });
    mockSendRaw.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Think: high" }));
    await waitFor(() =>
      expect(screen.getByRole("dialog", { name: "Session thinking level" })).toBeVisible(),
    );
    await waitFor(() => expect(screen.getByRole("option", { name: /^off/ })).toBeDefined());
    fireEvent.click(screen.getByRole("option", { name: /^off/ }));
    expect(mockSendRaw).toHaveBeenCalledWith(
      "s1",
      JSON.stringify({ type: "set_thinking_level", level: "off" }),
    );
    expect(mockSendRaw).not.toHaveBeenCalledWith("s1", JSON.stringify({ type: "get_settings" }));
    expect(screen.getByRole("button", { name: "Think: high" })).toBeDefined();
  });

  it("rejects delayed capabilities after model changes and never revives A→B→A intent", async () => {
    const { piRpcGetAvailableThinkingLevels } = await import("../services/piRpc");
    let resolve!: (value: { levels: string[] }) => void;
    vi.mocked(piRpcGetAvailableThinkingLevels).mockImplementationOnce(
      () =>
        new Promise((yes) => {
          resolve = yes;
        }),
    );
    const { store } = renderPanel({ currentThinkingLevel: "high", currentModel: "p/A" });
    fireEvent.click(screen.getByRole("button", { name: "Think: high" }));
    act(() =>
      store.dispatch(sessionStatusSnapshotUpdated({ sessionId: "s1", currentModel: "p/B" })),
    );
    act(() =>
      store.dispatch(sessionStatusSnapshotUpdated({ sessionId: "s1", currentModel: "p/A" })),
    );
    await act(async () => resolve({ levels: ["max"] }));
    expect(store.getState().piRpc.sessions.s1.thinkingCapabilities?.status).not.toBe("ready");
    expect(screen.queryByRole("dialog", { name: "Session thinking level" })).toBeNull();
    expect(
      mockSendRaw.mock.calls.some(([, json]) => String(json).includes("set_thinking_level")),
    ).toBe(false);
  });

  it("routes /settings to the single App Settings Pi subsection without RPC", () => {
    const { store } = renderPanel();
    mockSendRaw.mockClear();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "/settings" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(store.getState().uiPrefs.appSettingsSection).toBe("pi");
    expect(mockSendRaw).not.toHaveBeenCalled();
  });

  it("shows compaction status and disables send for /compact", () => {
    renderPanel();
    const textarea = input();
    const sendButton = screen.getByRole("button", { name: "Send" });

    fireEvent.change(textarea, { target: { value: "/compact" } });
    fireEvent.click(sendButton);

    const compactRequest = JSON.parse(mockSendRaw.mock.calls.at(-1)![1]);
    expect(compactRequest).toEqual({ type: "compact", id: expect.any(String) });
    expect(mockSendRaw.mock.calls.at(-1)![0]).toBe("s1");
    expect(screen.getByRole("status").textContent).toContain("Compacting context...");
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  });

  it("dispatches running state immediately on send and disables the button", () => {
    const { store } = renderPanel();
    const textarea = input();
    const sendButton = screen.getByRole("button", { name: "Send" });

    fireEvent.change(textarea, { target: { value: "hello pi" } });
    expect(sendButton).not.toHaveAttribute("disabled");

    fireEvent.click(sendButton);

    expect(mockSendInput).toHaveBeenCalledWith(
      "s1",
      "hello pi",
      undefined,
      true,
      store.getState().piRpc.sessions.s1.pendingInputId,
    );
    expect(store.getState().piRpc.sessions.s1.pendingInputId).toEqual(expect.any(String));
    expect(store.getState().piRpc.sessions.s1.isRunning).toBe(true);
    expect(screen.queryByRole("button", { name: "Send" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Queue" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Steer" })).toBeDisabled();
  });
});

it("keeps a started form protected in a tab that shows no transcript", async () => {
  const store = createPanelStore();
  store.dispatch(textReceived({ sessionId: "s1", delta: STARTED_FORM }));
  const key = interactionProtocolKey(
    store.getState().piRpc.sessions.s1.activityLog[0] as Extract<
      PiRpcActivityEntry,
      { type: "text" }
    >,
    0,
    0,
  );
  let hasInput = () => false;
  renderWithProviders(
    <PiHarnessPanel
      sessionId="s1"
      isActive={false}
      questionnaireDrafts={{ [key]: { ...createEmptyQuestionnaireDraft(), generalComment: "x" } }}
      registerCloseInputCheck={(check) => {
        hasInput = check;
        return () => {};
      }}
    />,
    { store },
  );
  expect(feed()).toBeNull();
  expect(hasInput()).toBe(true);
  await waitFor(() => expect(mockComposerInput).toHaveBeenCalledWith("s1", true));
});

it("says a watcher's answer is waiting and takes it on request, clearing the form", async () => {
  const store = createPanelStore();
  store.dispatch(textReceived({ sessionId: "s1", delta: STARTED_FORM }));
  const key = interactionProtocolKey(
    store.getState().piRpc.sessions.s1.activityLog[0] as Extract<
      PiRpcActivityEntry,
      { type: "text" }
    >,
    0,
    0,
  );
  const clear = vi.fn();
  renderWithProviders(
    <PiHarnessPanel
      sessionId="s1"
      questionnaireDrafts={{ [key]: { ...createEmptyQuestionnaireDraft(), generalComment: "x" } }}
      onClearQuestionnaireDraft={clear}
    />,
    { store },
  );
  expect(screen.queryByText("Duty's answer is waiting.")).toBeNull();
  act(() => {
    store.dispatch(
      watcherWaitingChanged({
        sessionId: "s1",
        watcher: "duty",
        text: "Questionnaire answers:\n- Scope (scope): user selected: A\n- Q2 (order): user wrote: Later",
      }),
    );
  });
  expect(screen.getByText("Duty's answer is waiting.")).toBeVisible();
  const waiting = screen.getByRole("region", { name: "Duty's waiting answer" });
  expect(waiting).toHaveTextContent("Scope: user selected: A");
  expect(waiting).toHaveTextContent("Q2: user wrote: Later");
  expect(waiting).not.toHaveTextContent("Questionnaire answers:");
  const useAnswer = screen.getByRole("button", { name: "Use Duty's answer" });
  expect(
    waiting.compareDocumentPosition(useAnswer) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  fireEvent.click(useAnswer);
  expect(mockComposerInput).toHaveBeenLastCalledWith("s1", true, true);
  expect(clear).toHaveBeenCalledWith(key);
});
