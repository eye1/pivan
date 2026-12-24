import { expect, it, vi } from "vitest";
import {
  composerCompactionPorts,
  executeSessionCommand,
  sendComposerInput,
  sendComposerQuestionnaire,
  submitComposerPrompt,
} from "../features/session-interaction/application/inputCommands";
import { prepareComposerAttachments } from "../features/session-interaction/application/composerAttachments";
import { derivePromptHistoryEntriesFromActivityLog } from "../features/session-interaction/domain/piPromptHistory";
import {
  promptSubmitted,
  sessionConnecting,
  sessionDiagnostic,
  sessionError,
  turnRunning,
  userInputSent,
} from "../features/session-interaction/state/piRpcSlice";
import { createCompactionRequestTracker, routePiCommand } from "../shared/pi";
import { formatError } from "../lib/format";
import { createTestStore } from "./factories/index";

const ready = { canSend: true, isCompacting: false, isRunning: false };
const png = (id: string) => ({ id, tempPath: `/tmp/${id}.png`, mimeType: "image/png" });
const images = [png("one"), png("two")];
const imageRefs = images.map(({ tempPath, mimeType }) => ({ tempPath, mimeType }));
const unavailable = new Error("transport unavailable");

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((accept, refuse) => {
    resolve = accept;
    reject = refuse;
  });
  return { promise, resolve, reject };
}

function send(
  overrides: Partial<Parameters<typeof sendComposerInput<(typeof images)[number]>>[0]>,
) {
  const ports = {
    clearDraft: vi.fn(),
    clearAttachments: vi.fn(),
    resetHistory: vi.fn(),
    queue: vi.fn(() => false),
    command: vi.fn(),
    prompt: vi.fn(),
    reject: vi.fn(),
  };
  return {
    ports,
    run: () =>
      sendComposerInput(
        { ...ready, raw: "draft", attachments: [], queueMode: "followUp", ...overrides },
        ports,
      ),
  };
}

it.each([
  ["empty", { raw: "" }],
  ["whitespace", { raw: "  " }],
  ["disabled", { canSend: false, attachments: images }],
  ["compacting", { isCompacting: true, attachments: images }],
  ["disabled during turn", { canSend: false, isRunning: true }],
  ["compacting during turn", { isCompacting: true, isRunning: true }],
  ["blank during turn", { isRunning: true, raw: "  " }],
  ["settings during turn", { isRunning: true, raw: "/settings" }],
  ["compact during turn", { isRunning: true, raw: "/compact" }],
] as const)("keeps draft, history and attachments untouched when %s", (_, overrides) => {
  const { ports, run } = send({ ...overrides });
  expect(run()).toBe(false);
  for (const effect of Object.values(ports)) expect(effect).not.toHaveBeenCalled();
});

it.each([false, true])(
  "rejects a slash command with images without consuming either (running=%s)",
  (isRunning) => {
    const {
      ports: { reject, ...other },
      run,
    } = send({ raw: "/name Smoke", isRunning, attachments: images });
    expect(run()).toBe(false);
    expect(reject).toHaveBeenCalledExactlyOnceWith(
      "Remove pasted image attachments before running a slash command.",
    );
    for (const effect of Object.values(other)) expect(effect).not.toHaveBeenCalled();
  },
);

it.each(["/settings", "/custom-confirm", "/skill:probe input"])(
  "keeps dropped files out of slash input %s, including commands owned by Pi",
  (raw) => {
    const { ports } = send({});
    const file = { id: "file-id" };
    expect(
      sendComposerInput({ ...ready, raw, attachments: [file], queueMode: "followUp" }, ports),
    ).toBe(false);
    expect(ports.reject).toHaveBeenCalledExactlyOnceWith(
      "Remove dropped files before running a slash command.",
    );
    for (const [effect, callback] of Object.entries(ports)) {
      if (effect !== "reject") expect(callback).not.toHaveBeenCalled();
    }
  },
);

it.each(["/settings", "/compact", "/name renamed"])(
  "routes %s as a local command, not a prompt",
  (raw) => {
    const { ports, run } = send({ raw });
    expect(run()).toBe(true);
    expect(ports.command).toHaveBeenCalledExactlyOnceWith(routePiCommand(raw));
    expect(ports.clearDraft).toHaveBeenCalledOnce();
    expect(ports.resetHistory).toHaveBeenCalledOnce();
    expect(ports.prompt).not.toHaveBeenCalled();
    expect(ports.queue).not.toHaveBeenCalled();
  },
);

it.each([
  ["/login anthropic", { mode: "login", providerRef: "anthropic" }],
  ["/logout", { mode: "logout" }],
] as const)("routes %s to the GUI without sending input or RPC", (raw, expected) => {
  const { ports } = send({ raw });
  const requestAuth = vi.fn();
  const sendRaw = vi.fn(async () => {});
  sendComposerInput(
    { ...ready, raw, attachments: [], queueMode: "followUp" },
    {
      ...ports,
      command: (action) =>
        executeSessionCommand(action, {
          requestAuth,
          sendRaw,
          compactionRequested: vi.fn(),
          turnStarted: vi.fn(),
          inputRecorded: vi.fn(),
          rejected: vi.fn(),
          failed: vi.fn(),
          renameFailed: vi.fn(),
          openUi: vi.fn(),
        }),
    },
  );
  expect(requestAuth).toHaveBeenCalledExactlyOnceWith(expected);
  expect(ports.prompt).not.toHaveBeenCalled();
  expect(sendRaw).not.toHaveBeenCalled();
});

it.each([
  [" edited prompt ", "edited prompt"],
  ["/custom-slash-prompt", "/custom-slash-prompt"],
  ["  ", ""],
])("submits %j as %j and resets recall", (raw, text) => {
  const { ports, run } = send({ raw, attachments: images });
  expect(run()).toBe(true);
  expect(ports.prompt).toHaveBeenCalledExactlyOnceWith(text, images);
  expect(ports.clearDraft).toHaveBeenCalledBefore(ports.prompt);
  expect(ports.resetHistory).toHaveBeenCalledBefore(ports.prompt);
});

it.each([false, true])(
  "only clears the attachment snapshot and recall when the queue accepts it (%s)",
  (accepted) => {
    const { ports, run } = send({
      raw: "  ",
      isRunning: true,
      queueMode: "steer",
      attachments: images,
    });
    ports.queue.mockReturnValue(accepted);
    expect(run()).toBe(accepted);
    expect(ports.queue).toHaveBeenCalledExactlyOnceWith("", "steer", images);
    expect(ports.clearAttachments).toHaveBeenCalledTimes(Number(accepted));
    expect(ports.resetHistory).toHaveBeenCalledTimes(Number(accepted));
    expect(ports.clearDraft).not.toHaveBeenCalled();
    expect(ports.prompt).not.toHaveBeenCalled();
  },
);

it.each([
  ["disabled", { canSend: false }, "answer"],
  ["confirming while running", { isRunning: true, confirmation: true }, "answer"],
  ["compacting", { isCompacting: true }, "answer"],
  ["blank", {}, "  "],
] as const)("doesn't hand off questionnaire attachments when %s", (_, status, message) => {
  const ports = { prompt: vi.fn(), queue: vi.fn(), take: vi.fn() };
  expect(sendComposerQuestionnaire(message, { ...ready, ...status }, images, ports)).toBe(false);
  expect(ports.prompt).not.toHaveBeenCalled();
  expect(ports.queue).not.toHaveBeenCalled();
  expect(ports.take).not.toHaveBeenCalled();
});

it.each([false, true])(
  "reports existing queue admission for an ordinary running answer (%s)",
  (accepted) => {
    const ports = { prompt: vi.fn(), queue: vi.fn().mockReturnValue(accepted), take: vi.fn() };
    expect(
      sendComposerQuestionnaire(
        " answer ",
        { ...ready, isRunning: true },
        [...images, { id: "file" }],
        ports,
      ),
    ).toBe(accepted);
    expect(ports.queue).toHaveBeenCalledExactlyOnceWith("answer", "followUp", images, {
      preserveDraft: true,
    });
    expect(ports.prompt).not.toHaveBeenCalled();
    if (accepted) expect(ports.take).toHaveBeenCalledExactlyOnceWith(images);
    else expect(ports.take).not.toHaveBeenCalled();
  },
);

it.each(["resolve", "reject"] as const)(
  "submits literal questionnaire text and releases only the captured images after %s",
  async (settlement) => {
    const store = createTestStore();
    store.dispatch(sessionConnecting("s1"));
    store.dispatch(sessionConnecting("s2"));
    const { promise, resolve, reject } = deferred<void>();
    const send = vi
      .fn<Parameters<typeof submitComposerPrompt>[1]["send"]>()
      .mockReturnValueOnce(promise)
      .mockResolvedValue(undefined);
    const onPromptSubmit = vi.fn();
    const fail = vi.fn((error: unknown, action: string) => {
      store.dispatch(sessionError({ sessionId: "s1", message: formatError(error, action) }));
    });
    const release = vi.fn();
    let pending = [...images];
    const clearAttachments = vi.fn(() => {
      pending = [];
    });
    const record = vi.fn((text: string, requestId: string, imageCount?: number) => {
      store.dispatch(
        userInputSent({ sessionId: "s1", text, ...(imageCount ? { imageCount } : {}) }),
      );
      store.dispatch(promptSubmitted({ sessionId: "s1", requestId }));
    });
    const newRequestId = vi.fn().mockReturnValueOnce("answer-id").mockReturnValueOnce("later-id");
    const submit = (text: string) =>
      submitComposerPrompt(
        { sessionId: "s1", text, attachments: pending },
        {
          clearAttachments,
          beforeSubmit: onPromptSubmit,
          newRequestId,
          record,
          send,
          fail,
          release,
        },
      );
    let sent: Promise<void> | undefined;
    expect(
      sendComposerQuestionnaire(" /answer ", ready, images, {
        prompt: (text) => {
          sent = submit(text);
        },
        queue: vi.fn(),
        take: vi.fn(),
      }),
    ).toBe(true);
    expect(clearAttachments).toHaveBeenCalledBefore(onPromptSubmit);
    expect(onPromptSubmit).toHaveBeenCalledBefore(record);
    expect(record).toHaveBeenCalledBefore(send);
    expect(onPromptSubmit).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledExactlyOnceWith("s1", "/answer", imageRefs, true, "answer-id");
    expect(release).not.toHaveBeenCalled();
    expect(pending).toEqual([]);
    expect(store.getState().piRpc.sessions.s1.activityLog[0]).toMatchObject({
      text: "/answer",
      imageCount: 2,
    });
    expect(
      derivePromptHistoryEntriesFromActivityLog(store.getState().piRpc.sessions.s1.activityLog),
    ).toEqual(["/answer"]);
    expect(store.getState().piRpc.sessions.s2.activityLog).toEqual([]);
    const later = png("later");
    pending.push(later);
    if (settlement === "resolve") resolve();
    else reject(unavailable);
    await sent;
    expect(release).toHaveBeenCalledExactlyOnceWith(images);
    expect(pending).toEqual([later]);
    if (settlement === "reject") {
      expect(fail).toHaveBeenCalledExactlyOnceWith(unavailable, "send Pi input");
      expect(store.getState().piRpc.sessions.s1.error).toBe(
        "Failed to send Pi input: transport unavailable",
      );
      expect(store.getState().piRpc.sessions.s2.error).toBeFalsy();
    } else expect(fail).not.toHaveBeenCalled();
    pending = [];
    await submit("later");
    expect(send).toHaveBeenLastCalledWith("s1", "later", undefined, true, "later-id");
    expect(store.getState().piRpc.sessions.s1.activityLog[1]).not.toHaveProperty("imageCount");
  },
);

it.each([1, 2])("uses a single activity label for %s image-only attachments", async (count) => {
  const record = vi.fn();
  const send = vi.fn(async () => {});
  const beforeSubmit = vi.fn();
  const release = vi.fn();
  const attachments = images.slice(0, count);
  await submitComposerPrompt(
    { sessionId: "s1", text: "", attachments },
    {
      clearAttachments: vi.fn(),
      beforeSubmit,
      newRequestId: () => "image-id",
      record,
      send,
      fail: vi.fn(),
      release,
    },
  );
  expect(beforeSubmit).toHaveBeenCalledOnce();
  expect(record).toHaveBeenCalledExactlyOnceWith(
    count === 1 ? "1 image attached" : "2 images attached",
    "image-id",
    undefined,
  );
  expect(send).toHaveBeenCalledExactlyOnceWith(
    "s1",
    "",
    imageRefs.slice(0, count),
    true,
    "image-id",
  );
  expect(release).toHaveBeenCalledExactlyOnceWith(attachments);
});

it.each(["active", "completed"])(
  "correlates compact rejection to the %s request without a session error",
  async (state) => {
    const store = createTestStore();
    store.dispatch(sessionConnecting("s1"));
    store.dispatch(turnRunning("s1"));
    const tracker = createCompactionRequestTracker();
    const setCompacting = vi.fn();
    const failed = vi.fn();
    const sendRaw = vi.fn(async () => {
      throw unavailable;
    });
    executeSessionCommand(routePiCommand("/compact"), {
      ...composerCompactionPorts(tracker, {
        newRequestId: () => "compact-id",
        setCompacting,
        diagnose: (error, action) =>
          store.dispatch(
            sessionDiagnostic({ sessionId: "s1", message: formatError(error, action) }),
          ),
      }),
      sendRaw,
      failed,
      turnStarted: vi.fn(),
      inputRecorded: vi.fn(),
      rejected: vi.fn(),
      renameFailed: vi.fn(),
      openUi: vi.fn(),
    });
    expect(setCompacting).toHaveBeenCalledWith(true, "Compacting context...");
    expect(setCompacting).toHaveBeenCalledBefore(sendRaw);
    expect(sendRaw).toHaveBeenCalledExactlyOnceWith(
      JSON.stringify({ type: "compact", id: "compact-id" }),
    );
    if (state === "completed") tracker.outcomeReceived();
    await Promise.resolve();
    expect(failed).not.toHaveBeenCalled();
    const session = store.getState().piRpc.sessions.s1;
    if (state === "active") {
      expect(setCompacting).toHaveBeenLastCalledWith(false, null);
      expect(session.activityLog).toContainEqual(
        expect.objectContaining({
          type: "status",
          status: "error: Failed to compact context: transport unavailable",
        }),
      );
    } else {
      expect(setCompacting).toHaveBeenCalledOnce();
      expect(session.activityLog).toHaveLength(0);
    }
    expect(session.isRunning).toBe(true);
    expect(session.error).toBeFalsy();
  },
);

it.each(["partial failure", "obsolete session", "success"])(
  "settles a paste batch: %s",
  async (scenario) => {
    const late = deferred<(typeof images)[number]>();
    let current = true;
    const add = vi.fn();
    const release = vi.fn();
    const failed = vi.fn();
    const done = prepareComposerAttachments(["one", "two"], {
      prepare: (name) => (name === "one" ? Promise.resolve(images[0]) : late.promise),
      isCurrent: () => current,
      add,
      release,
      failed,
    });
    expect(add).not.toHaveBeenCalled();
    current = scenario !== "obsolete session";
    if (scenario === "partial failure") late.reject(unavailable);
    else late.resolve(images[1]);
    await done;
    if (scenario === "success") {
      expect(add).toHaveBeenCalledExactlyOnceWith(images);
      expect(release).not.toHaveBeenCalled();
    } else {
      expect(add).not.toHaveBeenCalled();
      expect(release).toHaveBeenCalledExactlyOnceWith(
        scenario === "partial failure" ? [images[0]] : images,
      );
    }
    if (scenario === "partial failure") expect(failed).toHaveBeenCalledExactlyOnceWith(unavailable);
    else expect(failed).not.toHaveBeenCalled();
  },
);
