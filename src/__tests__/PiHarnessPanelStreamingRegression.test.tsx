import { act, fireEvent, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PiHarnessPanel } from "../features/session-interaction/ui/PiHarnessPanel";
import { piRpcLoadSessionActivity, piRpcSendInput, piRpcSendRaw } from "../services/piRpc";
import { createTestStore } from "./factories/index";
import { installResizeObserverMock, renderWithProviders } from "./test-utils";

const { handlers, unlisten, subscribeCalls } = vi.hoisted(() => ({
  handlers: {} as Record<string, ((payload: any) => void) | undefined>,
  unlisten: vi.fn(),
  subscribeCalls: [] as string[],
}));

vi.mock("../services/piRpcEvents", () => {
  const subscribe = (name: string) =>
    vi.fn(async (cb: (payload: any) => void) => {
      subscribeCalls.push(name);
      handlers[name] = cb;
      return unlisten;
    });

  return {
    onPiRpcStatus: subscribe("status"),
    onPiRpcText: subscribe("text"),
    onPiRpcThinking: subscribe("thinking"),
    onPiRpcThinkingEnd: subscribe("thinkingEnd"),
    onPiRpcMessageEnd: subscribe("messageEnd"),
    onPiRpcToolUse: subscribe("toolUse"),
    onPiRpcToolResult: subscribe("toolResult"),
    onPiRpcQuestion: subscribe("question"),
    onPiRpcDone: subscribe("done"),
    onPiRpcAgentStart: subscribe("agentStart"),
    onPiRpcAgentEnd: subscribe("agentEnd"),
    onPiRpcToolOutputUpdate: subscribe("toolOutputUpdate"),
    onPiRpcQueueUpdate: subscribe("queueUpdate"),
    onPiRpcProgress: subscribe("progress"),
    onPiRpcCompactionStart: subscribe("compactionStart"),
    onPiRpcCompactionEnd: subscribe("compactionEnd"),
    onPiRpcResponse: subscribe("response"),
    onPiRpcError: subscribe("error"),
    onPiRpcToolCallUpdate: subscribe("toolCallUpdate"),
    onPiRpcWorkspaceCommands: subscribe("workspaceCommands"),
    onPublicationAvailable: subscribe("publicationAvailable"),
  };
});

vi.mock("../services/piRpcRefresh", () => ({
  refreshPiRpcCommands: vi.fn(),
  refreshPiRpcSessionSnapshot: vi.fn(),
  refreshPiRpcSettings: vi.fn(),
  refreshPiRpcStats: vi.fn(),
  refreshPiRpcState: vi.fn(),
  probePiRpcState: vi.fn(() => ({ requestId: "probe", sent: Promise.resolve() })),
}));

vi.mock("../services/piRpc", () => ({
  piRpcGetAvailableThinkingLevels: vi.fn(async () => ({
    levels: ["off", "low", "medium", "high", "xhigh"],
  })),
  piRpcHydrateActivityEntry: vi.fn(),
  piRpcLoadSessionActivity: vi.fn(),
  piRpcSendInput: vi.fn(),
  piRpcSendAbort: vi.fn(),
  piRpcSendAnswer: vi.fn(),
  piRpcSendRaw: vi.fn(() => Promise.resolve()),
  piRpcSendRawAndWaitForResponse: async (sessionId: string, json: string) => {
    await vi.mocked(piRpcSendRaw)(sessionId, json);
  },
  piRpcSendRawAndWaitForResponsePayload: vi.fn(async () => ({
    success: true,
    data: {
      model: { provider: "fixture", id: "saved" },
      thinkingLevel: "off",
      levels: ["off"],
    },
  })),
}));

vi.mock("../services/workspace", () => ({
  scanCurrentWorkspace: vi.fn(),
  readWorkspaceFile: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: vi.fn(() => Promise.resolve()),
}));

vi.mock("../features/git/nativeSync", () => ({
  isNativePiGitSyncEnabled: () => false,
}));

vi.mock("../store/thunks/harnessThunks", () => ({}));

function createStreamingStore() {
  return createTestStore({
    piRpc: {
      sessions: {
        s1: {
          sessionId: "s1",
          isConnected: true,
          isRunning: false,
          status: "idle",
          activityLog: [],
          activeQuestion: null,
          error: null,
        },
      },
    },
  });
}

async function flushPiEventSetup() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("PiHarnessPanel — Pi RPC streaming regression", () => {
  beforeEach(() => {
    installResizeObserverMock();
    vi.clearAllMocks();
    subscribeCalls.length = 0;
    Object.keys(handlers).forEach((key) => delete handlers[key]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders initial and post-tool model waits only at genuine live boundaries", async () => {
    vi.useFakeTimers();
    const store = createStreamingStore();
    const { container } = renderWithProviders(
      <PiHarnessPanel sessionId="s1" draftText="" onDraftTextChange={() => undefined} />,
      { store },
    );
    await flushPiEventSetup();
    const waiting = () =>
      container.querySelector(".pi-status-text")?.textContent === "Waiting for model…";
    expect(waiting()).toBe(false);
    act(() => handlers.agentStart?.({ sessionId: "s1", eventType: "agent_start" }));
    expect(waiting()).toBe(true);
    expect(container.querySelector(".pi-status-text")).toHaveStyle({ textTransform: "none" });
    act(() => {
      handlers.text?.({ sessionId: "s1", delta: "first" });
      vi.advanceTimersByTime(20);
    });
    expect(waiting()).toBe(false);
    act(() => {
      handlers.agentStart?.({ sessionId: "s1", eventType: "agent_start" });
      vi.advanceTimersByTime(5_000);
    });
    expect(waiting()).toBe(false);
    act(() => {
      handlers.messageEnd?.({
        sessionId: "s1",
        data: { role: "assistant", content: [{ type: "text", text: "first" }] },
      });
      handlers.toolUse?.({ sessionId: "s1", id: "a", name: "bash", input: {} });
      handlers.toolUse?.({ sessionId: "s1", id: "b", name: "bash", input: {} });
      handlers.toolOutputUpdate?.({
        sessionId: "s1",
        toolUseId: "a",
        partialResult: { content: [] },
      });
      handlers.toolResult?.({ sessionId: "s1", toolUseId: "a", content: "", isError: false });
    });
    expect(waiting()).toBe(false);
    act(() =>
      handlers.toolResult?.({ sessionId: "s1", toolUseId: "b", content: "", isError: true }),
    );
    expect(waiting()).toBe(true);
    act(() => handlers.agentStart?.({ sessionId: "s1", eventType: "turn_start" }));
    expect(waiting()).toBe(true);
    act(() => {
      handlers.progress?.({
        sessionId: "s1",
        eventType: "model_output_start",
        message: "Model output started",
      });
      handlers.progress?.({ sessionId: "s1", eventType: "model_output_start" });
      handlers.progress?.({
        sessionId: "s1",
        eventType: "model_output_start",
        message: "Thinking started",
      });
    });
    expect(waiting()).toBe(false);
    const statusEntries = store
      .getState()
      .piRpc.sessions.s1.activityLog.filter((entry) => entry.type === "status");
    expect(statusEntries.map((entry) => entry.status)).not.toEqual(
      expect.arrayContaining(["Model output started", "model_output_start", "Thinking started"]),
    );
    act(() => {
      handlers.text?.({ sessionId: "s1", delta: "Model output started" });
      vi.advanceTimersByTime(20);
    });
    expect(store.getState().piRpc.sessions.s1.activityLog).toContainEqual(
      expect.objectContaining({ type: "text", delta: "Model output started" }),
    );
    act(() => {
      handlers.thinking?.({ sessionId: "s1", delta: "thought" });
      handlers.messageEnd?.({
        sessionId: "s1",
        data: { role: "assistant", content: [{ type: "thinking", thinking: "thought" }] },
      });
      handlers.agentEnd?.({ sessionId: "s1", willRetry: false });
    });
    expect(waiting()).toBe(false);
    expect(store.getState().piRpc.sessions.s1.isRunning).toBe(true);
    act(() => handlers.done?.({ sessionId: "s1" }));
    expect(waiting()).toBe(false);
    expect(store.getState().piRpc.sessions.s1.isRunning).toBe(false);
  });

  it("excludes questions, retry backoff and compaction through real event wiring", async () => {
    const store = createStreamingStore();
    const { container } = renderWithProviders(
      <PiHarnessPanel sessionId="s1" draftText="" onDraftTextChange={() => undefined} />,
      { store },
    );
    await flushPiEventSetup();
    const waiting = () =>
      container.querySelector(".pi-status-text")?.textContent === "Waiting for model…";
    act(() => {
      handlers.agentStart?.({ sessionId: "s1", eventType: "turn_start" });
      handlers.question?.({ sessionId: "s1", id: "q", method: "confirm", message: "Continue?" });
    });
    expect(waiting()).toBe(false);
    act(() => {
      handlers.done?.({ sessionId: "s1" });
      handlers.agentStart?.({ sessionId: "s1", eventType: "turn_start" });
      handlers.progress?.({
        sessionId: "s1",
        eventType: "auto_retry_start",
        delayMs: 1_000,
        message: "Retry",
      });
    });
    expect(waiting()).toBe(false);
    act(() => handlers.agentStart?.({ sessionId: "s1", eventType: "turn_start" }));
    expect(waiting()).toBe(true);
    act(() => handlers.compactionStart?.({ sessionId: "s1", reason: "auto" }));
    expect(waiting()).toBe(false);
    expect(container.querySelector(".pi-status-text")?.textContent).toContain("compact");
    act(() => {
      handlers.compactionEnd?.({ sessionId: "s1", reason: "auto", willRetry: false });
      handlers.done?.({ sessionId: "s1" });
    });
    expect(waiting()).toBe(false);
  });

  it("renders one complete assistant response after split streaming and preserves the next tool-using message", async () => {
    const store = createStreamingStore();
    renderWithProviders(
      <PiHarnessPanel sessionId="s1" draftText="" onDraftTextChange={() => undefined} />,
      { store },
    );
    await flushPiEventSetup();
    const prefix =
      "Created E0005/T0857 — Prevent Python bytecode from widening local CI profiles. Checks: no bytecode follow";
    const full = `${prefix}-on widening. Next: implementation.`;
    act(() => {
      handlers.text?.({ sessionId: "s1", delta: prefix });
      handlers.progress?.({
        sessionId: "s1",
        eventType: "extension_diagnostic",
        message: "Status between chunks",
      });
      handlers.text?.({ sessionId: "s1", delta: full.slice(prefix.length) });
      handlers.messageEnd?.({
        sessionId: "s1",
        data: { id: "m1", role: "assistant", content: [{ type: "text", text: full }] },
      });
    });
    expect(screen.getAllByText(full)).toHaveLength(1);
    expect(screen.queryByText(prefix)).not.toBeInTheDocument();
    expect(store.getState().piRpc.sessions.s1.isRunning).toBe(true);
    act(() => {
      handlers.toolUse?.({
        sessionId: "s1",
        id: "read-1",
        name: "read",
        input: { path: "fixture.md" },
      });
      handlers.toolResult?.({
        sessionId: "s1",
        toolUseId: "read-1",
        content: "Fixture read",
        isError: false,
      });
      handlers.text?.({ sessionId: "s1", delta: full });
      handlers.messageEnd?.({
        sessionId: "s1",
        data: { id: "m2", role: "assistant", content: [{ type: "text", text: full }] },
      });
      handlers.done?.({ sessionId: "s1" });
    });
    expect(screen.getAllByText(full)).toHaveLength(2);
    expect(
      store.getState().piRpc.sessions.s1.activityLog.filter((entry) => entry.type === "tool-use"),
    ).toHaveLength(1);
    expect(store.getState().piRpc.sessions.s1.isRunning).toBe(false);
  });

  it("keeps listeners subscribed and preserves exact streamed chunks across changing parent callbacks", async () => {
    vi.useFakeTimers();
    const store = createStreamingStore();
    let activeRename = vi.fn();
    let activeCommandRename = vi.fn(async () => undefined);
    const renderPanel = () => (
      <PiHarnessPanel
        sessionId="s1"
        draftText=""
        onDraftTextChange={() => undefined}
        onRename={activeRename}
        onCommandRename={activeCommandRename}
      />
    );
    const { rerender } = renderWithProviders(renderPanel(), { store });
    await flushPiEventSetup();

    const initialSubscribeCount = subscribeCalls.length;
    expect(initialSubscribeCount).toBeGreaterThan(0);

    act(() => {
      handlers.thinking?.({ sessionId: "s1", delta: "I " });
      handlers.thinking?.({ sessionId: "s1", delta: "need " });
    });

    rerender(renderPanel());
    await flushPiEventSetup();

    expect(unlisten).not.toHaveBeenCalled();
    expect(subscribeCalls).toHaveLength(initialSubscribeCount);

    act(() => {
      handlers.thinking?.({ sessionId: "s1", delta: "to find " });
      handlers.thinking?.({ sessionId: "s1", delta: "the answer." });
      handlers.thinkingEnd?.({ sessionId: "s1" });
      handlers.text?.({ sessionId: "s1", delta: "This " });
    });

    const initialRename = activeRename;
    activeRename = vi.fn();
    activeCommandRename = vi.fn(async () => undefined);
    rerender(renderPanel());
    await flushPiEventSetup();

    expect(unlisten).not.toHaveBeenCalled();
    expect(subscribeCalls).toHaveLength(initialSubscribeCount);

    act(() => {
      handlers.response?.({
        sessionId: "s1",
        command: "get_state",
        data: { sessionName: "Fresh parent callback" },
      });
      handlers.response?.({
        sessionId: "s1",
        command: "list_sessions",
        data: {
          sessions: [
            {
              id: "resume-1",
              path: "/tmp/t0554-resume.jsonl",
              label: "T0554 controlled resume",
              timestamp: "2026-07-13T16:00:00Z",
            },
          ],
        },
      });
      handlers.text?.({ sessionId: "s1", delta: "repo " });
      handlers.text?.({ sessionId: "s1", delta: "is stable." });
      vi.advanceTimersByTime(20);
    });

    const activityLog = store.getState().piRpc.sessions.s1.activityLog;
    const thinking = activityLog.find((entry) => entry.type === "thinking");
    const text = activityLog.find((entry) => entry.type === "text");

    expect(thinking?.delta).toBe("I need to find the answer.");
    expect(text?.delta).toBe("This repo is stable.");
    expect(initialRename).not.toHaveBeenCalled();
    expect(activeRename).toHaveBeenCalledWith("Fresh parent callback");
    expect(screen.getByText("T0554 controlled resume")).toBeInTheDocument();

    vi.mocked(piRpcLoadSessionActivity).mockResolvedValue({
      sessionPath: "/tmp/t0554-resume.jsonl",
      entries: [],
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("option", { name: /T0554 controlled resume/ }));
    });
    expect(
      vi.mocked(piRpcSendRaw).mock.calls.map(([sid, json]) => [sid, JSON.parse(json)]),
    ).toContainEqual([
      "s1",
      { type: "switch_session", sessionPath: "/tmp/t0554-resume.jsonl", id: expect.any(String) },
    ]);
  });

  it("renders and submits an exact questionnaire streamed across a parent rerender", async () => {
    vi.useFakeTimers();
    const store = createStreamingStore();
    let onRename = vi.fn();
    const renderPanel = () => (
      <PiHarnessPanel
        sessionId="s1"
        draftText=""
        onDraftTextChange={() => undefined}
        onRename={onRename}
        onCommandRename={async () => undefined}
      />
    );
    const { rerender } = renderWithProviders(renderPanel(), { store });
    await flushPiEventSetup();

    const questionnaire = `~~~json\n${JSON.stringify({
      type: "pivan-questionnaire",
      style: "confirmation",
      title: "T0554 stream integrity",
      confirmLabel: "Confirm stream integrity",
      confirmMessage: "Questionnaire answers: stream integrity confirmed",
      questions: [
        {
          id: "integrity",
          label: "Stream integrity",
          prompt: "Did the full questionnaire survive streaming?",
          options: [{ value: "confirm", label: "Confirm stream integrity" }],
          allowOther: true,
        },
      ],
    })}\n~~~`;
    const split = Math.floor(questionnaire.length / 2);

    act(() => {
      handlers.text?.({ sessionId: "s1", delta: questionnaire.slice(0, split) });
    });
    onRename = vi.fn();
    rerender(renderPanel());
    await flushPiEventSetup();

    act(() => {
      handlers.text?.({ sessionId: "s1", delta: questionnaire.slice(split) });
      handlers.done?.({ sessionId: "s1" });
    });

    expect(unlisten).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Confirmation")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Confirm stream integrity" }));
    expect(piRpcSendInput).toHaveBeenCalledWith(
      "s1",
      "Questionnaire answers: stream integrity confirmed",
      undefined,
      true,
      expect.any(String),
    );
  });

  describe("queueing one message during a running turn", () => {
    function DraftPanel() {
      const [draft, setDraft] = useState("");
      return <PiHarnessPanel sessionId="s1" draftText={draft} onDraftTextChange={setDraft} />;
    }

    async function renderRunningPanel() {
      const store = createStreamingStore();
      renderWithProviders(<DraftPanel />, { store });
      await flushPiEventSetup();
      act(() => handlers.agentStart?.({ sessionId: "s1", eventType: "agent_start" }));
      expect(store.getState().piRpc.sessions.s1.isRunning).toBe(true);
      const textarea = () => screen.getByPlaceholderText("Enter to queue · Option+Enter to steer");
      const type = (value: string) => fireEvent.change(textarea(), { target: { value } });
      const sentRequestId = () => vi.mocked(piRpcSendInput).mock.calls.at(-1)?.[4] as string;
      return { textarea, type, sentRequestId };
    }

    it("queues with the visible Queue and Steer buttons", async () => {
      const { type, textarea } = await renderRunningPanel();
      type("via button");
      fireEvent.click(screen.getByRole("button", { name: "Steer" }));
      expect(piRpcSendInput).toHaveBeenLastCalledWith(
        "s1",
        "via button",
        undefined,
        true,
        expect.any(String),
        "steer",
      );
      expect(textarea()).toHaveValue("");
      expect(screen.getByRole("button", { name: "Queue" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Steer" })).toBeDisabled();
    });

    const answersText = "Questionnaire answers:\n- Scope (scope): user selected: Layout";
    function selectQuestionnaireAnswer() {
      const questionnaire = `\`\`\`json\n${JSON.stringify({
        type: "pivan-questionnaire",
        questions: [{ id: "scope", label: "Scope", prompt: "Which checks?", options: ["Layout"] }],
      })}\n\`\`\``;
      act(() => handlers.text?.({ sessionId: "s1", delta: questionnaire }));
      const answer = screen.getByRole("radio", { name: "Layout" });
      fireEvent.click(answer);
      return answer;
    }

    it("queues an ordinary questionnaire as a follow-up and restores its draft on rejection", async () => {
      const { type, textarea, sentRequestId } = await renderRunningPanel();
      const answer = selectQuestionnaireAnswer();
      type("First message");
      fireEvent.keyDown(textarea(), { key: "Enter" });
      const firstRequest = sentRequestId();
      type("Unrelated draft");
      const submit = screen.getByRole("button", { name: "Queue answers to Pi" });
      fireEvent.click(submit);
      expect(sentRequestId()).toBe(firstRequest);
      expect(screen.getByText(/One message is already queued/)).toBeVisible();
      expect(answer).toBeChecked();
      expect(submit).toBeEnabled();
      act(() =>
        handlers.response?.({
          sessionId: "s1",
          command: "prompt",
          success: false,
          responseId: firstRequest,
        }),
      );
      type("Unrelated draft");
      fireEvent.click(submit);
      expect(piRpcSendInput).toHaveBeenLastCalledWith(
        "s1",
        answersText,
        undefined,
        true,
        expect.any(String),
        "followUp",
      );
      expect(textarea()).toHaveValue("Unrelated draft");
      expect(screen.getByText("Answers queued")).toHaveAttribute("role", "status");
      expect(answer).toBeDisabled();
      act(() =>
        handlers.response?.({
          sessionId: "s1",
          command: "prompt",
          success: false,
          responseId: sentRequestId(),
        }),
      );
      expect(textarea()).toHaveValue(`${answersText}\n\nUnrelated draft`);
      expect(answer).toBeChecked();
      expect(submit).toBeEnabled();
    });

    it.each(["cancel", "disconnect", "delivered"] as const)(
      "projects questionnaire state from the queue and transcript after %s",
      async (outcome) => {
        const { textarea, sentRequestId } = await renderRunningPanel();
        const answer = selectQuestionnaireAnswer();
        const comment = screen.getByRole("textbox", { name: "Additional comments (optional)" });
        fireEvent.change(comment, { target: { value: "Keep the draft" } });
        fireEvent.click(screen.getByRole("button", { name: "Queue answers to Pi" }));
        act(() => {
          handlers.queueUpdate?.({ sessionId: "s1", steeringCount: 0, followUpCount: 1 });
          handlers.response?.({
            sessionId: "s1",
            command: "prompt",
            success: true,
            responseId: sentRequestId(),
            data: { disposition: "queued" },
          });
        });
        expect(screen.getByText("Answers queued")).toBeVisible();
        expect(comment).toBeDisabled();
        const sentText = `${answersText}\n\nAdditional comments:\nKeep the draft`;
        if (outcome === "cancel") {
          fireEvent.keyDown(textarea(), { key: "Escape" });
          const clear = vi
            .mocked(piRpcSendRaw)
            .mock.calls.map(([, json]) => JSON.parse(json))
            .find((command) => command.type === "clear_queue");
          expect(clear).toBeDefined();
          act(() =>
            handlers.response?.({
              sessionId: "s1",
              command: "clear_queue",
              success: true,
              responseId: clear.id,
              data: { steering: [], followUp: [sentText] },
            }),
          );
          expect(textarea()).toHaveValue(sentText);
        } else if (outcome === "disconnect") {
          act(() => handlers.status?.({ sessionId: "s1", status: "disconnected" }));
        } else {
          act(() =>
            handlers.queueUpdate?.({ sessionId: "s1", steeringCount: 0, followUpCount: 0 }),
          );
        }
        expect(screen.queryByText("Answers queued")).toBeNull();
        if (outcome === "delivered") {
          expect(screen.getByRole("button", { name: "Answers sent" })).toBeDisabled();
          expect(screen.getByText(/Questionnaire answers:/)).toBeVisible();
        } else {
          expect(screen.queryByRole("button", { name: "Answers sent" })).toBeNull();
          expect(answer).toBeChecked();
          expect(comment).toHaveValue("Keep the draft");
          expect(comment).toBeEnabled();
        }
      },
    );

    it("restores the text again on a second cancel in the same session", async () => {
      const { type, textarea, sentRequestId } = await renderRunningPanel();
      for (const [round, words] of [
        [1, "first thought"],
        [2, "second thought"],
      ] as const) {
        type(words);
        fireEvent.keyDown(textarea(), { key: "Enter" });
        act(() => {
          handlers.queueUpdate?.({ sessionId: "s1", steeringCount: 0, followUpCount: 1 });
          handlers.response?.({
            sessionId: "s1",
            command: "prompt",
            success: true,
            responseId: sentRequestId(),
            data: { disposition: "queued" },
          });
        });
        fireEvent.click(screen.getByRole("button", { name: /Edit queued/ }));
        const clear = vi
          .mocked(piRpcSendRaw)
          .mock.calls.map(([, json]) => JSON.parse(json))
          .filter((command) => command.type === "clear_queue")
          .at(-1);
        expect(
          vi.mocked(piRpcSendRaw).mock.calls.filter(([, j]) => j.includes("clear_queue")),
        ).toHaveLength(round);
        act(() => {
          handlers.queueUpdate?.({ sessionId: "s1", steeringCount: 0, followUpCount: 0 });
          handlers.response?.({
            sessionId: "s1",
            command: "clear_queue",
            success: true,
            responseId: clear.id,
            data: { steering: [], followUp: [words] },
          });
        });
        expect(textarea()).toHaveValue(words);
        type("");
      }
    });
  });
});
