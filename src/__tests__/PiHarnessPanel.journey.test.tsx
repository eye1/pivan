import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PiHarnessPanel } from "../features/session-interaction/ui/PiHarnessPanel";
import { ActivityFeed } from "../features/session-interaction/ui/ActivityFeed";
import {
  activityLoaded,
  responseMeasurementReceived,
  sessionConnecting,
  turnIdle,
  textReceived,
  toolUseEnded,
} from "../features/session-interaction/state/piRpcSlice";
import type { PiRpcResponsePayload } from "../types/piRpc";
import { invoke } from "../services/nativeTransport";
import { measurementFixture } from "./factories/piResponseMeasurement";
import { createTestStore } from "./factories/index";
import { installResizeObserverMock, renderWithProviders } from "./test-utils";

type Listener = (event: { payload: unknown }) => void;
const handlers = new Map<string, Set<Listener>>();
function emit(name: string, payload: unknown) {
  act(() => handlers.get(name)?.forEach((listener) => listener({ payload })));
}
vi.mock("../services/nativeTransport", async (original) => ({
  ...(await original<typeof import("../services/nativeTransport")>()),
  invoke: vi.fn(async () => undefined),
  listen: async (name: string, listener: Listener) => {
    const listeners = handlers.get(name) ?? new Set<Listener>();
    handlers.set(name, listeners);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
}));

vi.mock("../features/session-interaction/ui/ActivityFeed", async (original) => {
  const { ActivityFeed: RealFeed } =
    await original<typeof import("../features/session-interaction/ui/ActivityFeed")>();
  return {
    ActivityFeed: vi.fn((props: React.ComponentProps<typeof RealFeed>) => <RealFeed {...props} />),
  };
});

beforeEach(() => {
  installResizeObserverMock();
  vi.mocked(ActivityFeed).mockClear();
});
afterEach(() => vi.restoreAllMocks());

function start(isRunning = true, copyAssistantReply = false) {
  const store = createTestStore({
    piRpc: {
      sessions: {
        s1: {
          sessionId: "s1",
          status: isRunning ? "running" : "idle",
          isConnected: true,
          isRunning,
          activityLog: [],
          activeQuestion: null,
          error: null,
        },
        foreign: {
          sessionId: "foreign",
          status: "running",
          isConnected: true,
          isRunning: true,
          activityLog: [],
          activeQuestion: null,
          error: null,
        },
      },
    },
  });
  return renderWithProviders(
    <PiHarnessPanel sessionId="s1" copyAssistantReply={copyAssistantReply} />,
    { store },
  );
}

function reply(command: string, data: unknown, sessionId = "s1", responseId?: string) {
  const payload: PiRpcResponsePayload = { command, data, sessionId, responseId, success: true };
  emit("pi-rpc:response", payload);
}

function latestRequest(type: string): string {
  for (const [command, args] of [...vi.mocked(invoke).mock.calls].reverse()) {
    if (command !== "pi_rpc_send_raw" || !args || !("sessionId" in args) || !("json" in args))
      continue;
    if (args.sessionId !== "s1" || typeof args.json !== "string") continue;
    const request = JSON.parse(args.json) as { type: string; id: string };
    if (request.type === type) return request.id;
  }
  throw new Error(`Expected ${type} for s1`);
}
const latestStatsRequest = () => latestRequest("get_session_stats");

it.each([false, true])(
  "sends one plain quick reply with running=%s and leaves the draft",
  async (running) => {
    vi.mocked(invoke).mockClear();
    const { store } = start(running);
    await act(async () => {});
    act(() =>
      store.dispatch(
        textReceived({
          sessionId: "s1",
          delta:
            'Which change?\n\n```json\n{"type":"pivan-replies","replies":[" Shorten it ","Remove the section"]}\n```',
        }),
      ),
    );
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "Unsent draft" } });
    const shorten = screen.getByRole("button", { name: "Shorten it" });
    expect(screen.getByText("Which change?")).toBeVisible();
    expect(screen.queryByText(/pivan-replies/)).not.toBeInTheDocument();
    act(() => {
      shorten.click();
      screen.getByRole("button", { name: "Remove the section" }).click();
    });
    const sends = vi.mocked(invoke).mock.calls.filter(([name]) => name === "pi_rpc_send_input");
    expect(sends).toEqual([
      [
        "pi_rpc_send_input",
        {
          sessionId: "s1",
          message: "Shorten it",
          images: null,
          operatorInput: true,
          requestId: expect.any(String),
          ...(running ? { streamingBehavior: "followUp" } : {}),
        },
      ],
    ]);
    expect(shorten).toBeDisabled();
    expect(input).toHaveValue("Unsent draft");

    const live = () => store.getState().piRpc.sessions.s1;
    if (!running) {
      expect(live().activityLog.at(-1)).toMatchObject({ type: "user-input", text: "Shorten it" });
      return;
    }
    expect(live().activityLog).not.toContainEqual(expect.objectContaining({ type: "user-input" }));
    reply("prompt", { disposition: "queued" }, "s1", live().queuedInput?.requestId);
    fireEvent.click(screen.getByRole("button", { name: /Edit queued follow-up/ }));
    reply(
      "clear_queue",
      { followUp: ["Shorten it"], steering: [] },
      "s1",
      latestRequest("clear_queue"),
    );
    expect(shorten).toBeEnabled();
    expect(input).toHaveValue("Shorten it\n\nUnsent draft");
    expect(live().activityLog).not.toContainEqual(expect.objectContaining({ type: "user-input" }));
  },
);

it.each([false, true])(
  "likes a finished reply without sending while running=%s, then batches with a reply",
  async (running) => {
    vi.mocked(invoke).mockClear();
    const { store } = start(running, true);
    await act(async () => {});
    const delta =
      'Which change?\n\n```json\n{"type":"pivan-replies","replies":["Shorten it","Remove it"]}\n```';
    act(() =>
      store.dispatch(
        activityLoaded({ sessionId: "s1", entries: [{ type: "text", delta, ts: 1 }] }),
      ),
    );
    const sendCalls = () =>
      vi.mocked(invoke).mock.calls.filter(([name]) => name === "pi_rpc_send_input");
    const like = screen.getByRole("button", { name: "Like message" });
    const disclosure = like.closest("details");
    const open = disclosure?.open;
    fireEvent.click(like);
    expect(like).toHaveAttribute("aria-pressed", "true");
    expect(disclosure?.open).toBe(open);
    fireEvent.click(like);
    expect(like).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(like);
    expect(sendCalls()).toHaveLength(0);
    expect(store.getState().piRpc.sessions.s1.isRunning).toBe(running);

    fireEvent.click(screen.getByRole("button", { name: "Shorten it" }));
    const expectedExcerpt = delta.replace(/\s+/g, " ");
    expect(sendCalls()).toEqual([
      [
        "pi_rpc_send_input",
        {
          sessionId: "s1",
          message: "Shorten it",
          images: null,
          operatorInput: true,
          requestId: expect.any(String),
          ...(running ? { streamingBehavior: "followUp" } : {}),
          likedExcerpts: [expectedExcerpt],
        },
      ],
    ]);
    expect(like).toHaveAttribute("aria-disabled", "true");
    const session = () => store.getState().piRpc.sessions.s1;
    const id = session().queuedInput?.requestId ?? session().pendingInputId;
    reply("prompt", { disposition: "started" }, "s1", id);
    expect(like).toHaveAccessibleName("Like message");
    expect(like).toHaveAttribute("aria-pressed", "true");
    expect(session().activityLog.at(-1)).toMatchObject({ type: "user-input", text: "Shorten it" });
    act(() => store.dispatch(turnIdle("s1")));
    const composer = screen.getByRole("textbox");
    fireEvent.change(composer, { target: { value: "Next plain message" } });
    fireEvent.keyDown(composer, { key: "Enter" });
    expect(sendCalls()).toHaveLength(2);
    expect(sendCalls()[1][1]).toMatchObject({ message: "Next plain message" });
    expect(sendCalls()[1][1]).not.toHaveProperty("likedExcerpts");
  },
);

it.each([
  {
    submit: "Send answers to Pi",
    authored: "Questionnaire answers:\n- Scope (scope): user selected: Shorter",
    fields: {},
    radio: "Shorter",
  },
  {
    submit: "Confirm scope",
    authored: "Confirmation: shorter scope.",
    fields: {
      style: "confirmation",
      confirmLabel: "Confirm scope",
      confirmMessage: "Confirmation: shorter scope.",
    },
  },
])(
  "batches a Like with '$submit' without changing the submitted text",
  async ({ submit, authored, fields, radio }) => {
    vi.mocked(invoke).mockClear();
    const { store } = start(false, true);
    await act(async () => {});
    const delta = `Which scope?\n\n\`\`\`json\n${JSON.stringify({
      type: "pivan-questionnaire",
      title: "Scope",
      ...fields,
      questions: [
        { id: "scope", label: "Scope", prompt: "Which scope?", options: ["Shorter", "Longer"] },
      ],
    })}\n\`\`\``;
    act(() =>
      store.dispatch(
        activityLoaded({ sessionId: "s1", entries: [{ type: "text", delta, ts: 1 }] }),
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Like message" }));
    if (radio) fireEvent.click(screen.getByRole("radio", { name: radio }));
    fireEvent.click(screen.getByRole("button", { name: submit }));
    expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === "pi_rpc_send_input")).toEqual([
      [
        "pi_rpc_send_input",
        {
          sessionId: "s1",
          message: authored,
          images: null,
          operatorInput: true,
          requestId: expect.any(String),
          likedExcerpts: [expect.stringMatching(/^Which scope\?/)],
        },
      ],
    ]);
    expect(store.getState().piRpc.sessions.s1.activityLog.at(-1)).toMatchObject({
      type: "user-input",
      text: authored,
      questionnaireAnswerKey: expect.any(String),
    });
  },
);

it("refreshes the busy session picker without replacing its filter or submitting a turn", async () => {
  vi.mocked(invoke).mockClear();
  const { store } = start();
  await act(async () => {});
  const first = { provider: "fixture", id: "live" };
  const added = { provider: "fixture", id: "listed" };
  reply("get_state", { model: first });
  fireEvent.click(screen.getByRole("button", { name: "fixture/live" }));
  const dialog = screen.getByRole("dialog", { name: "Select Model" });
  const filter = screen.getByRole("textbox", { name: "Filter Select Model" });
  await waitFor(() => latestRequest("get_available_models"));
  const initialId = latestRequest("get_available_models");
  reply("get_available_models", { models: [first] }, "s1", initialId);
  await screen.findByRole("option", { name: /fixture\/live/ });

  const button = screen.getByRole("button", { name: "Refresh choices" });
  fireEvent.click(button);
  fireEvent.change(filter, { target: { value: "li" } });
  expect(button).toBeDisabled();
  expect(screen.getByRole("option", { name: /fixture\/live/ })).toBeVisible();
  await waitFor(() => latestRequest("pivan_reload_models"));
  const refreshId = latestRequest("pivan_reload_models");
  reply("pivan_reload_models", null, "foreign", refreshId);
  expect(latestRequest("get_available_models")).toBe(initialId);
  reply("pivan_reload_models", null, "s1", refreshId);
  await waitFor(() => expect(latestRequest("get_available_models")).not.toBe(initialId));
  reply(
    "get_available_models",
    { models: [first, added] },
    "s1",
    latestRequest("get_available_models"),
  );
  fireEvent.click(await screen.findByRole("option", { name: /fixture\/listed/ }));
  expect(dialog).not.toBeInTheDocument();
  expect(filter).toHaveValue("li");
  expect(invoke).toHaveBeenCalledWith("pi_rpc_send_raw", {
    sessionId: "s1",
    json: JSON.stringify({ type: "set_model", provider: "fixture", modelId: "listed" }),
  });
  expect(invoke).not.toHaveBeenCalledWith("pi_rpc_send_input", expect.anything());
  expect(store.getState().piRpc.sessions.s1.isRunning).toBe(true);
});

it("routes live RPC status and only this session’s measurements into the Session bar", async () => {
  vi.spyOn(Date, "now").mockReturnValue(1_000_000);
  const { store, container } = start();
  await act(async () => {});
  const progress = screen.getByRole("progressbar", { name: "Context used" });
  expect(progress).toHaveAttribute("aria-valuenow", "0");
  reply("get_state", {
    model: { provider: "fixture", id: "live", contextWindow: 1_000_000 },
    thinkingLevel: "off",
    cost: 0.25,
    tokensUsed: 13,
    contextWindow: 100,
  });
  reply("get_settings", { settings: { thinkingLevel: "high" } });
  reply(
    "get_state",
    { model: { provider: "fixture", id: "other" }, thinkingLevel: "high" },
    "foreign",
  );
  expect(screen.getByText("fixture/live")).toBeVisible();
  expect(screen.getByRole("button", { name: "Think: off" })).toBeVisible();
  expect(screen.queryByText("Think: high")).toBeNull();
  expect(screen.getByText("1M")).toBeVisible();
  expect(screen.getByText("$0.25")).toBeVisible();
  expect(progress).toHaveAttribute("aria-valuetext", "13% used; model context capacity: 1M tokens");
  act(() => {
    store.dispatch(
      responseMeasurementReceived({
        sessionId: "s1",
        measurement: measurementFixture(),
        receivedAt: Date.now(),
      }),
    );
    store.dispatch(
      responseMeasurementReceived({
        sessionId: "foreign",
        measurement: measurementFixture({ phase: "retrying" }),
        receivedAt: Date.now(),
      }),
    );
  });
  const bar = container.querySelector(".pi-status-bar")!;
  expect(bar.querySelector(".pi-status-primary .pi-response-measurements")).toHaveTextContent(
    "First 2.0s",
  );
  expect(bar).not.toHaveTextContent(/Last |Retrying/);
  expect(bar.querySelectorAll(".pi-response-measurements")).toHaveLength(1);
});

it.each(["state first", "stats first"])("renders only LLM turns with %s", async (order) => {
  vi.mocked(invoke).mockClear();
  start();
  await act(async () => {});
  const identity = { sessionId: "saved", sessionFile: "/saved.jsonl" };
  const startupStats = latestStatsRequest();
  const state = () => reply("get_state", { ...identity, messageCount: 262 });
  const stats = () =>
    reply("get_session_stats", { ...identity, assistantMessages: 98 }, "s1", startupStats);
  if (order === "state first") {
    state();
    expect(screen.queryByText(/^⟳/)).not.toBeInTheDocument();
    stats();
  } else {
    stats();
    state();
  }
  expect(screen.getByText("⟳98")).toBeVisible();
  expect(screen.queryByText("⟳262")).not.toBeInTheDocument();

  emit("pi-rpc:done", { sessionId: "s1" });
  const afterTurn = latestStatsRequest();
  expect(afterTurn).not.toBe(startupStats);
  reply("get_session_stats", { ...identity, assistantMessages: 99 }, "s1", afterTurn);
  expect(screen.getByText("⟳99")).toBeVisible();
});

it.each(["new_session", "switch_session", "resume_session", "fork", "clone"])(
  "%s clears the previous count until current stats arrive",
  async (command) => {
    vi.mocked(invoke).mockClear();
    start();
    await act(async () => {});
    const old = { sessionId: "old", sessionFile: "/old.jsonl" };
    const next = { sessionId: "next", sessionFile: "/next.jsonl" };
    const oldStats = latestStatsRequest();
    reply("get_state", old);
    reply("get_session_stats", { ...old, assistantMessages: 98 }, "s1", oldStats);
    expect(screen.getByText("⟳98")).toBeVisible();

    reply(command, { cancelled: false });
    const newStats = latestStatsRequest();
    expect(newStats).not.toBe(oldStats);
    reply("get_session_stats", { ...old, assistantMessages: 98 }, "s1", oldStats);
    expect(screen.queryByText(/^⟳/)).not.toBeInTheDocument();

    reply("get_session_stats", { ...next, assistantMessages: 3 }, "s1", newStats);
    reply("get_state", { ...next, messageCount: 8 });
    expect(screen.getByText("⟳3")).toBeVisible();
  },
);

it("passes through the exact inline diff activity after an unrelated store update", async () => {
  const activityFeed = vi.mocked(ActivityFeed);
  const { store } = start();
  await act(async () => {});
  const log = () => activityFeed.mock.lastCall![0].activityLog;
  expect(log()).toEqual([]);
  act(() =>
    store.dispatch(
      toolUseEnded({
        sessionId: "s1",
        toolUseId: "guard-edit",
        content: "edit complete",
        isError: false,
        toolName: "edit",
        filePath: "/ws/src/guard-inline.ts",
        diffPayload: { before: "const before = true;", after: "const after = true;" },
      }),
    ),
  );
  const raw = store.getState().piRpc.sessions.s1.activityLog;
  expect(log()).toBe(raw);
  expect(raw).toEqual([
    expect.objectContaining({
      type: "tool-result",
      filePath: "/ws/src/guard-inline.ts",
      toolName: "edit",
      diffPayload: expect.objectContaining({ before: "const before = true;" }),
    }),
  ]);
  const before = store.getState();
  act(() => store.dispatch(sessionConnecting("unrelated")));
  expect(store.getState()).not.toBe(before);
  expect(store.getState().piRpc.sessions.s1.activityLog).toBe(raw);
  expect(log()).toBe(raw);
});
