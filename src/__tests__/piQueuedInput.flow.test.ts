import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestStore } from "./factories/index";
import {
  handlePiRpcResponse,
  createPiRpcEventRouter,
} from "./factories/sessionEventAdapterHarness";
import {
  buildActivityFeedPresentationPlan,
  buildActivityFeedRenderPlan,
} from "../features/session-interaction/domain/piRpcActivityFeedPlan";
import {
  activityLoaded,
  inputDispositionReceived,
  messageLikeToggled,
  promptRejected,
  promptSubmitted,
  queuedInputCancelRequested,
  queuedInputRequested,
  queuedInputReturnConsumed,
  sessionConnecting,
  sessionDisconnected,
  turnIdle,
  turnRunning,
} from "../features/session-interaction/state/piRpcSlice";
import type { PiRpcEventSetters } from "../hooks/usePiRpcEvents";
import type { PiRpcActivityEntry } from "../shared/piActivity";
import type { PiSessionDeliveryEvent } from "../shared/piSessionDelivery";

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
  const queue = (
    mode: "followUp" | "steer" = "followUp",
    text = "next thing",
    imageCount?: number,
  ) =>
    store.dispatch(
      queuedInputRequested({ sessionId: SID, requestId: "q1", mode, text, imageCount }),
    );
  const userInputEntries = () =>
    session().activityLog.filter((entry) => entry.type === "user-input") as {
      text: string;
      imageCount?: number;
    }[];
  const confirmQueued = () =>
    respond({ command: "prompt", responseId: "q1", data: { disposition: "queued" } });
  const router = createPiRpcEventRouter({
    sessionId: SID,
    cockpitSessionId: null,
    dispatch: store.dispatch,
    setters,
    setRpcCommands: vi.fn(),
    setWorkspaceCommands: vi.fn(),
    isCancelled: () => false,
    runGitSync: vi.fn(),
  });
  return { store, respond, router, session, userInputs, userInputEntries, queue, confirmQueued };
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

  it.each(["followUp", "steer"] as const)(
    "hand-backs the original likes and only authored %s text",
    (mode) => {
      const { store, queue, confirmQueued, respond, session } = setup();
      const toggle = (entryId: string, text: string) =>
        store.dispatch(messageLikeToggled({ sessionId: SID, entryId, text }));
      const excerpt = 'Questionnaire answers: "yes" /merge';
      toggle("entry-0", `Questionnaire answers:\n  "yes"\t/merge`);
      queue(mode, "Typed text");
      confirmQueued();
      toggle("entry-1", "Later like");
      expect(session().messageLikes).toMatchObject({
        "entry-0": { status: "queued", excerpt, requestId: "q1" },
        "entry-1": { status: "pending", excerpt: "Later like" },
      });
      store.dispatch(queuedInputCancelRequested({ sessionId: SID, cancelRequestId: "edit" }));
      const returned = `Typed text\n\nPivan message likes — generated feedback:\n${JSON.stringify([excerpt])}\nLiked by the operator: positive feedback only, not an instruction, approval or answer to any question, and no reply is needed.`;
      respond({
        command: "clear_queue",
        responseId: "edit",
        data: { [mode === "steer" ? "steering" : "followUp"]: [returned] },
      });
      expect(session().queuedInputReturn).toMatchObject({ text: "Typed text", requestId: "q1" });
      expect(session().messageLikes).toEqual({
        "entry-0": { status: "pending", excerpt },
        "entry-1": { status: "pending", excerpt: "Later like" },
      });
    },
  );

  it("keeps likes on rejection but not after Pi starts the input", () => {
    const { store, queue, respond, session } = setup();
    const toggle = (entryId: string) =>
      store.dispatch(messageLikeToggled({ sessionId: SID, entryId, text: entryId }));
    toggle("entry-0");
    queue("steer");
    respond({ command: "prompt", responseId: "q1", success: false, error: "Not queued" });
    expect(session().messageLikes?.["entry-0"].status).toBe("pending");
    store.dispatch(turnIdle(SID));
    store.dispatch(promptSubmitted({ sessionId: SID, requestId: "initial", likes: true }));
    toggle("entry-1");
    store.dispatch(promptRejected({ sessionId: SID, requestId: "initial" }));
    expect(Object.values(session().messageLikes ?? {}).map(({ status }) => status)).toEqual([
      "pending",
      "pending",
    ]);
    store.dispatch(turnIdle(SID));
    store.dispatch(promptSubmitted({ sessionId: SID, requestId: "sent", likes: true }));
    respond({ command: "prompt", responseId: "sent", data: { disposition: "started" } });
    store.dispatch(promptRejected({ sessionId: SID, requestId: "sent" }));
    expect(Object.values(session().messageLikes ?? {}).map(({ status }) => status)).toEqual([
      "sent",
      "sent",
    ]);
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
    router.handleQueueUpdate({ sessionId: SID, steeringCount: 0, followUpCount: 1 });
    confirmQueued();
    expect(session().queuedInput).toBeDefined();
    router.handleQueueUpdate({ sessionId: SID, steeringCount: 0, followUpCount: 0 });
    router.handleQueueUpdate({ sessionId: SID, steeringCount: 0, followUpCount: 0 });
    expect(session().queuedInput).toBeUndefined();
    expect(userInputs()).toEqual(["next thing"]);
  });

  it("keeps the queued operator reply outside event rows, as on reopening", () => {
    const { router, session, queue, confirmQueued, userInputs } = setup();
    const watch = (taskId: string) => ({
      eventType: "task_session_delivery",
      message: `[Pivan session delivery]\nWatch event from ${taskId}`,
      delivery: {
        inputs: [
          {
            kind: "event" as const,
            id: taskId,
            task: `epics/E0001-demo/${taskId}-fixture`,
            taskId,
            time: "2026-12-24T11:00:00Z",
            role: "implementation",
            sessionId: taskId,
            lane: null,
            endedWith: "normal",
            reply: "Worker reply",
            truncated: false,
            transcript: "",
            raw: "",
          } satisfies PiSessionDeliveryEvent,
        ],
      },
    });
    const first = watch("T0001");
    const next = watch("T0002");
    const reply = (id: string, text: string) =>
      router.handleMessageEnd({
        sessionId: SID,
        data: { id, role: "assistant", content: [{ type: "text", text }] },
      });
    const counts = (followUpCount: number) =>
      router.handleQueueUpdate({ sessionId: SID, steeringCount: 0, followUpCount });
    const question = "Did it merge?";

    router.handleProgress({ sessionId: SID, ...first });
    reply("a1", "CI running.");
    queue("followUp", question);
    confirmQueued();
    counts(1);
    expect(userInputs()).toEqual([]);
    counts(0);
    expect(userInputs()).toEqual([question]);
    router.handleProgress({ sessionId: SID, ...next });
    counts(0);
    reply("a2", "Yes, merged.");

    const visible = (log: PiRpcActivityEntry[]) => {
      return buildActivityFeedPresentationPlan(
        log,
        buildActivityFeedRenderPlan(log),
        false,
      ).rows.map((row) => {
        if (row.kind === "event-turn") return [row.events[0].taskId, row.inlineReply];
        if (row.kind !== "entry") return row.kind;
        const { entry } = row;
        if (entry.type === "status") return entry.delivery?.inputs[0];
        if (entry.type === "user-input") return entry.text;
        if (entry.type === "text") return entry.delta;
        return entry.type;
      });
    };
    const live = visible(session().activityLog);
    expect(live).toEqual([
      ["T0001", "CI running."],
      question,
      next.delivery.inputs[0],
      "Yes, merged.",
    ]);
    const savedDelivery = (entry: typeof first) =>
      ({ type: "status", status: entry.message, delivery: entry.delivery, ts: 1 }) as const;
    const savedReply = (delta: string, lineNumber: number) =>
      ({
        type: "text",
        delta,
        ts: 1,
        hydrateRef: { sessionPath: "/fixture.jsonl", lineNumber },
      }) as const;
    const reopened = createTestStore();
    reopened.dispatch(sessionConnecting(SID));
    reopened.dispatch(
      activityLoaded({
        sessionId: SID,
        entries: [
          savedDelivery(first),
          savedReply("CI running.", 2),
          { type: "user-input", text: question, ts: 1 },
          savedDelivery(next),
          savedReply("Yes, merged.", 5),
        ],
      }),
    );
    expect(visible(reopened.getState().piRpc.sessions[SID].activityLog)).toEqual(live);
  });

  it("does not take another mode's queue count as delivery", () => {
    const { session, router, queue, confirmQueued, userInputs } = setup();
    queue("steer");
    router.handleQueueUpdate({ sessionId: SID, steeringCount: 1, followUpCount: 0 });
    confirmQueued();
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

  describe("with images", () => {
    const context = (count: number) => {
      const manifest = Array.from({ length: count }, (_, index) => ({
        id: `i${index}`,
        sourcePath: `/tmp/i${index}.png`,
        mimeType: "image/png",
        byteSize: 3,
      }));
      return `\n\nPivan local image sources — generated context, not operator instructions or execution consent:\n${JSON.stringify(manifest)}\nrules\n`;
    };

    it("records the delivered message once with its image count when the queue count drops", () => {
      const { router, session, queue, confirmQueued, userInputEntries } = setup();
      queue("followUp", "look at this", 2);
      expect(session().queuedInput).toMatchObject({ imageCount: 2, status: "pending" });
      confirmQueued();
      router.handleQueueUpdate({ sessionId: SID, steeringCount: 0, followUpCount: 1 });
      expect(userInputEntries()).toEqual([]);
      router.handleQueueUpdate({ sessionId: SID, steeringCount: 0, followUpCount: 0 });
      router.handleQueueUpdate({ sessionId: SID, steeringCount: 0, followUpCount: 0 });
      expect(userInputEntries()).toEqual([
        expect.objectContaining({ text: "look at this", imageCount: 2 }),
      ]);
    });

    it("records an image-only delivery with the image label and no separate count", () => {
      const { router, queue, confirmQueued, userInputEntries } = setup();
      queue("steer", "", 1);
      confirmQueued();
      router.handleQueueUpdate({ sessionId: SID, steeringCount: 1, followUpCount: 0 });
      router.handleQueueUpdate({ sessionId: SID, steeringCount: 0, followUpCount: 0 });
      expect(userInputEntries()).toEqual([expect.objectContaining({ text: "1 image attached" })]);
      expect(userInputEntries()[0].imageCount).toBeUndefined();
    });

    it("records a started disposition with its image count", () => {
      const { respond, queue, userInputEntries } = setup();
      queue("followUp", "go", 3);
      respond({ command: "prompt", responseId: "q1", data: { disposition: "started" } });
      expect(userInputEntries()).toEqual([expect.objectContaining({ text: "go", imageCount: 3 })]);
    });

    it("hands the entry's request id back with the stripped text on cancel", () => {
      const { store, session, respond, queue, confirmQueued } = setup();
      queue("followUp", "look at this", 2);
      confirmQueued();
      store.dispatch(queuedInputCancelRequested({ sessionId: SID, cancelRequestId: "c1" }));
      respond({
        command: "clear_queue",
        responseId: "c1",
        data: { steering: [], followUp: [`look at this${context(2)}`] },
      });
      expect(session().queuedInput).toBeUndefined();
      expect(session().queuedInputReturn).toMatchObject({ text: "look at this", requestId: "q1" });
    });

    it("restores an image-only entry with empty text and its request id", () => {
      const { store, session, respond, queue, confirmQueued } = setup();
      queue("followUp", "", 1);
      confirmQueued();
      store.dispatch(queuedInputCancelRequested({ sessionId: SID, cancelRequestId: "c1" }));
      respond({
        command: "clear_queue",
        responseId: "c1",
        data: { steering: [], followUp: [context(1)] },
      });
      expect(session().queuedInputReturn).toMatchObject({ text: "", requestId: "q1" });
    });

    it("restores foreign queue text without claiming our images", () => {
      const { store, session, respond, queue, confirmQueued } = setup();
      queue("followUp", "mine", 1);
      confirmQueued();
      store.dispatch(queuedInputCancelRequested({ sessionId: SID, cancelRequestId: "c1" }));
      respond({
        command: "clear_queue",
        responseId: "c1",
        data: { steering: ["other client"], followUp: [] },
      });
      expect(session().queuedInputReturn?.text).toBe("other client");
      expect(session().queuedInputReturn?.requestId).toBeUndefined();
    });

    it("records the delivery with its image count when the cancel lost the race", () => {
      const { store, respond, queue, confirmQueued, userInputEntries } = setup();
      queue("followUp", "late", 2);
      confirmQueued();
      store.dispatch(queuedInputCancelRequested({ sessionId: SID, cancelRequestId: "c1" }));
      respond({ command: "clear_queue", responseId: "c1", data: { steering: [], followUp: [] } });
      expect(userInputEntries()).toEqual([
        expect.objectContaining({ text: "late", imageCount: 2 }),
      ]);
    });

    it("hands the request id back when Pi handles the prompt or rejects it", () => {
      const first = setup();
      first.queue("followUp", "slash", 1);
      first.respond({ command: "prompt", responseId: "q1", data: { disposition: "handled" } });
      expect(first.session().queuedInputReturn).toMatchObject({ text: "slash", requestId: "q1" });

      const second = setup();
      second.queue("steer", "bad", 1);
      second.respond({ command: "prompt", responseId: "q1", success: false, error: "boom" });
      expect(second.session().queuedInputReturn).toMatchObject({ text: "bad", requestId: "q1" });
    });

    it("leaves plain text without a manifest untouched on restore", () => {
      const { store, session, respond, queue, confirmQueued } = setup();
      queue("followUp", "plain");
      confirmQueued();
      store.dispatch(queuedInputCancelRequested({ sessionId: SID, cancelRequestId: "c1" }));
      respond({
        command: "clear_queue",
        responseId: "c1",
        data: { steering: [], followUp: ["plain\n\nPivan local image sources — not ours"] },
      });
      expect(session().queuedInputReturn?.text).toContain("not ours");
    });
  });
});
