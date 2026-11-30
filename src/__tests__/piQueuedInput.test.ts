import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestStore } from "./factories/index";
import {
  handlePiRpcResponse,
  createPiRpcEventRouter,
} from "./factories/sessionEventAdapterHarness";
import {
  inputDispositionReceived,
  queuedInputCancelRequested,
  queuedInputRequested,
  queuedInputReturnConsumed,
  sessionConnecting,
  sessionDisconnected,
  turnRunning,
} from "../features/session-interaction/state/piRpcSlice";
import type { PiRpcEventSetters } from "../hooks/usePiRpcEvents";

vi.mock("../services/piRpcRefresh", () => ({
  refreshPiRpcAvailableThinkingLevels: vi.fn(),
  refreshPiRpcStats: vi.fn(),
  refreshPiRpcState: vi.fn(),
  probePiRpcState: vi.fn(() => ({ requestId: "probe", sent: Promise.resolve() })),
  refreshPiRpcSettings: vi.fn(),
  refreshPiRpcCommands: vi.fn(),
  refreshPiRpcSessionSnapshot: vi.fn(),
}));

const SID = "s1";

function setup() {
  const store = createTestStore();
  store.dispatch(sessionConnecting(SID));
  store.dispatch(turnRunning(SID));
  const setters = { inputRef: { current: null } } as unknown as PiRpcEventSetters;
  const respond = (payload: Record<string, unknown>) =>
    handlePiRpcResponse({
      payload: { sessionId: SID, success: true, ...payload } as never,
      sessionId: SID,
      dispatch: store.dispatch,
      setters,
      setRpcCommands: vi.fn(),
    });
  const session = () => store.getState().piRpc.sessions[SID];
  const userInputs = () =>
    session()
      .activityLog.filter((entry) => entry.type === "user-input")
      .map((entry) => (entry as { text: string }).text);
  const queue = (mode: "followUp" | "steer" = "followUp", text = "next thing") =>
    store.dispatch(queuedInputRequested({ sessionId: SID, requestId: "q1", mode, text }));
  const confirmQueued = () =>
    respond({ command: "prompt", responseId: "q1", data: { disposition: "queued" } });
  const router = createPiRpcEventRouter({
    sessionId: SID,
    cockpitSessionId: null,
    pendingPromptPreviewRef: { current: null },
    dispatch: store.dispatch,
    setters,
    setRpcCommands: vi.fn(),
    setWorkspaceCommands: vi.fn(),
    isCancelled: () => false,
    runGitSync: vi.fn(),
  });
  return { store, respond, router, session, userInputs, queue, confirmQueued };
}

describe("queued operator input", () => {
  beforeEach(() => vi.clearAllMocks());

  it("shows a pending row, confirms it, and keeps it out of the transcript", () => {
    const { session, queue, confirmQueued, userInputs } = setup();
    queue("steer");
    expect(session().queuedInput).toMatchObject({ mode: "steer", status: "pending" });
    confirmQueued();
    expect(session().queuedInput?.status).toBe("queued");
    expect(userInputs()).toEqual([]);
  });

  it("refuses a second queued message while one is waiting", () => {
    const { store, session, queue } = setup();
    queue("followUp", "first");
    store.dispatch(
      queuedInputRequested({ sessionId: SID, requestId: "q2", mode: "steer", text: "second" }),
    );
    expect(session().queuedInput).toMatchObject({ requestId: "q1", text: "first" });
  });

  it("records the message once when Pi delivers it and the queue count drops", () => {
    const { session, router, queue, confirmQueued, userInputs } = setup();
    queue();
    // Pi announces the queue before it answers the prompt.
    router.handleQueueUpdate({ sessionId: SID, steeringCount: 0, followUpCount: 1 });
    confirmQueued();
    expect(session().queuedInput).toBeDefined();
    router.handleQueueUpdate({ sessionId: SID, steeringCount: 0, followUpCount: 0 });
    router.handleQueueUpdate({ sessionId: SID, steeringCount: 0, followUpCount: 0 });
    expect(session().queuedInput).toBeUndefined();
    expect(userInputs()).toEqual(["next thing"]);
  });

  it("does not take another mode's queue count as delivery", () => {
    const { session, router, queue, confirmQueued, userInputs } = setup();
    queue("steer");
    router.handleQueueUpdate({ sessionId: SID, steeringCount: 1, followUpCount: 0 });
    confirmQueued();
    // Another client's follow-ups change; our steering message is still waiting.
    router.handleQueueUpdate({ sessionId: SID, steeringCount: 1, followUpCount: 2 });
    router.handleQueueUpdate({ sessionId: SID, steeringCount: 1, followUpCount: 0 });
    expect(session().queuedInput?.status).toBe("queued");
    expect(userInputs()).toEqual([]);
  });

  it("never reads an empty queue as delivery before the entry was seen waiting", () => {
    const { session, router, queue, confirmQueued, userInputs } = setup();
    queue("steer");
    confirmQueued();
    router.handleQueueUpdate({ sessionId: SID, steeringCount: 0, followUpCount: 2 });
    expect(session().queuedInput?.status).toBe("queued");
    expect(userInputs()).toEqual([]);
  });

  it("treats a started disposition as an ordinary prompt and drops the row", () => {
    const { session, respond, queue, userInputs } = setup();
    queue();
    respond({ command: "prompt", responseId: "q1", data: { disposition: "started" } });
    expect(session().queuedInput).toBeUndefined();
    expect(userInputs()).toEqual(["next thing"]);
  });

  it.each([
    ["handled response", { data: { disposition: "handled" } }],
    ["rejected response", { success: false, error: "no" }],
  ])("returns the text for a %s without a transcript entry", (_label, extra) => {
    const { session, respond, queue, userInputs } = setup();
    queue();
    respond({ command: "prompt", responseId: "q1", ...extra });
    expect(session().queuedInput).toBeUndefined();
    expect(session().queuedInputReturn?.text).toBe("next thing");
    expect(userInputs()).toEqual([]);
  });

  it("restores the cleared text on cancel and never records it", () => {
    const { store, session, router, respond, queue, confirmQueued, userInputs } = setup();
    queue();
    confirmQueued();
    store.dispatch(queuedInputCancelRequested({ sessionId: SID, cancelRequestId: "c1" }));
    // The emptied queue snapshot arrives while the cancel is in flight.
    router.handleQueueUpdate({ sessionId: SID, steeringCount: 0, followUpCount: 0 });
    expect(session().queuedInput?.status).toBe("cancelling");
    respond({
      command: "clear_queue",
      responseId: "c1",
      data: { steering: [], followUp: ["next thing"] },
    });
    expect(session().queuedInput).toBeUndefined();
    expect(session().queuedInputReturn?.text).toBe("next thing");
    expect(userInputs()).toEqual([]);
  });

  it("never reuses a hand-back id after the previous one was consumed", () => {
    const { store, session, respond, queue, confirmQueued } = setup();
    const cancelOnce = (cancelId: string) => {
      store.dispatch(
        queuedInputRequested({ sessionId: SID, requestId: "q1", mode: "followUp", text: "again" }),
      );
      confirmQueued();
      store.dispatch(queuedInputCancelRequested({ sessionId: SID, cancelRequestId: cancelId }));
      respond({
        command: "clear_queue",
        responseId: cancelId,
        data: { steering: [], followUp: ["again"] },
      });
      const id = session().queuedInputReturn?.id;
      store.dispatch(queuedInputReturnConsumed({ sessionId: SID, id: id as number }));
      return id as number;
    };
    void queue;
    const first = cancelOnce("c1");
    const second = cancelOnce("c2");
    expect(second).toBeGreaterThan(first);
    expect(session().queuedInputReturn).toBeUndefined();
  });

  it("resolves the cancel/deliver race from the clear_queue reply: already sent", () => {
    const { store, session, respond, queue, confirmQueued, userInputs } = setup();
    queue();
    confirmQueued();
    store.dispatch(queuedInputCancelRequested({ sessionId: SID, cancelRequestId: "c1" }));
    respond({ command: "clear_queue", responseId: "c1", data: { steering: [], followUp: [] } });
    expect(session().queuedInput).toBeUndefined();
    expect(session().queuedInputReturn).toBeUndefined();
    expect(userInputs()).toEqual(["next thing"]);
    expect(
      session().activityLog.some(
        (entry) => entry.type === "status" && entry.status === "Queued message was already sent",
      ),
    ).toBe(true);
  });

  it("restores unexpected extra queued text as well, never dropping it", () => {
    const { store, session, respond, queue, confirmQueued } = setup();
    queue();
    confirmQueued();
    store.dispatch(queuedInputCancelRequested({ sessionId: SID, cancelRequestId: "c1" }));
    respond({
      command: "clear_queue",
      responseId: "c1",
      data: { steering: ["other client"], followUp: ["next thing"] },
    });
    expect(session().queuedInputReturn?.text).toBe("other client\n\nnext thing");
  });

  it("keeps the entry queued when clear_queue fails", () => {
    const { store, session, respond, queue, confirmQueued } = setup();
    queue();
    confirmQueued();
    store.dispatch(queuedInputCancelRequested({ sessionId: SID, cancelRequestId: "c1" }));
    respond({ command: "clear_queue", responseId: "c1", success: false, error: "boom" });
    expect(session().queuedInput).toMatchObject({ status: "queued" });
    expect(session().queuedInput?.cancelRequestId).toBeUndefined();
  });

  it("forgets the local queue on disconnect and reconnect", () => {
    const { store, session, queue, confirmQueued } = setup();
    queue();
    confirmQueued();
    store.dispatch(sessionDisconnected(SID));
    expect(session().queuedInput).toBeUndefined();
    queue();
    store.dispatch(sessionConnecting(SID));
    expect(session().queuedInput).toBeUndefined();
  });

  it("ignores dispositions for unrelated requests", () => {
    const { store, session, queue } = setup();
    queue();
    store.dispatch(
      inputDispositionReceived({ sessionId: SID, requestId: "other", disposition: "handled" }),
    );
    expect(session().queuedInput?.status).toBe("pending");
  });
});
