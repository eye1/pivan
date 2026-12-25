import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { handleDevBridgeDom } from "../app/devBridgeDom";
import {
  queueCleared,
  queuedInputRequested,
  inputDispositionReceived,
  messageLikeToggled,
  sessionConnecting,
  turnRunning,
} from "../features/session-interaction/state/piRpcSlice";
import {
  Composer,
  composer,
  deleteImage,
  pasteImage,
  sendAbort,
  sendInput,
  sendRaw,
} from "./factories/composerDom";
import { piRpcCreateTempImageAttachment } from "../services/piRpc";
import { createTestStore } from "./factories/index";
import { renderWithProviders } from "./test-utils";

it("keeps likes on slash commands and includes them on an attachment-only send", async () => {
  const store = createTestStore();
  store.dispatch(sessionConnecting("s1"));
  store.dispatch(messageLikeToggled({ sessionId: "s1", entryId: "entry-0", text: "A reply" }));
  renderWithProviders(<Composer />, { store });
  fireEvent.keyDown(composer(), { key: "Enter" });
  expect(sendInput).not.toHaveBeenCalled();
  fireEvent.change(composer(), { target: { value: "/handled" } });
  fireEvent.keyDown(composer(), { key: "Enter" });
  expect(sendInput).toHaveBeenLastCalledWith("s1", "/handled", undefined, true, expect.any(String));
  const requestId = store.getState().piRpc.sessions.s1.pendingInputId!;
  act(() =>
    store.dispatch(
      inputDispositionReceived({ sessionId: "s1", disposition: "handled", requestId }),
    ),
  );
  pasteImage(composer(), "clip");
  await screen.findByRole("button", { name: /Remove clip/ });
  fireEvent.keyDown(composer(), { key: "Enter" });
  expect(sendInput).toHaveBeenLastCalledWith(
    "s1",
    "",
    [{ tempPath: "/tmp/clip.png", mimeType: "image/png" }],
    true,
    expect.any(String),
    undefined,
    undefined,
    ["A reply"],
  );
});

it("returns a Like to pending after the native prompt write rejects", async () => {
  const store = createTestStore();
  store.dispatch(sessionConnecting("s1"));
  store.dispatch(messageLikeToggled({ sessionId: "s1", entryId: "entry-0", text: "A reply" }));
  sendInput.mockRejectedValueOnce(new Error("Offline"));
  renderWithProviders(<Composer initialDraft="Please expand" />, { store });
  fireEvent.keyDown(composer(), { key: "Enter" });
  await waitFor(() =>
    expect(store.getState().piRpc.sessions.s1.messageLikes?.["entry-0"].status).toBe("pending"),
  );
  fireEvent.change(composer(), { target: { value: "Please expand" } });
  fireEvent.keyDown(composer(), { key: "Enter" });
  expect(sendInput).toHaveBeenCalledTimes(2);
  expect(sendInput).toHaveBeenLastCalledWith(
    "s1",
    "Please expand",
    undefined,
    true,
    expect.any(String),
    undefined,
    undefined,
    ["A reply"],
  );
});

it("recalls before stale autocomplete and restores a draft", () => {
  const autocomplete = vi.fn(() => true);
  const view = renderWithProviders(
    <Composer autocomplete={autocomplete} history={["already sent"]} />,
  );
  expect(fireEvent.keyDown(composer(), { key: "ArrowUp" })).toBe(false);
  expect(autocomplete).not.toHaveBeenCalled();
  expect(composer()).toHaveValue("already sent");
  fireEvent.keyDown(composer(), { key: "ArrowDown" });
  expect(composer()).toHaveValue("");
  fireEvent.change(composer(), { target: { value: "/m" } });
  fireEvent.keyDown(composer(), { key: "ArrowUp" });
  expect(autocomplete).toHaveBeenCalledOnce();
  expect(composer()).toHaveValue("/m");
  view.rerender(<Composer history={["already sent"]} />);
  fireEvent.keyDown(composer(), { key: "ArrowUp" });
  fireEvent.keyDown(composer(), { key: "ArrowDown" });
  expect(composer()).toHaveValue("/m");
});

it("does not consume native ArrowUp on a later line, and never moves a replacement caret", () => {
  const frames: FrameRequestCallback[] = [];
  const frame = vi
    .spyOn(window, "requestAnimationFrame")
    .mockImplementation((callback) => frames.push(callback));
  try {
    const view = renderWithProviders(
      <Composer initialDraft={"first\nsecond"} history={["history"]} />,
    );
    const old = composer();
    old.setSelectionRange(old.value.length, old.value.length);
    expect(fireEvent.keyDown(old, { key: "ArrowUp" })).toBe(true);
    expect(old).toHaveValue("first\nsecond");
    old.setSelectionRange(0, 0);
    fireEvent.keyDown(old, { key: "ArrowUp" });
    old.setSelectionRange(0, 0);
    act(() => frames.shift()?.(0));
    expect([old.selectionStart, old.selectionEnd]).toEqual([7, 7]);
    fireEvent.keyDown(old, { key: "ArrowDown" });
    const pending = frames.shift();
    expect(pending).toBeDefined();
    view.rerender(<Composer key="replacement" initialDraft="replacement" history={["history"]} />);
    const replacement = composer();
    replacement.setSelectionRange(2, 2);
    act(() => pending?.(0));
    expect([replacement.selectionStart, replacement.selectionEnd]).toEqual([2, 2]);
    fireEvent.keyDown(replacement, { key: "ArrowUp" });
    expect(replacement).toHaveValue("history");
  } finally {
    frame.mockRestore();
  }
});

it.each(["session switch", "shorter history"])(
  "forgets the navigation position after %s",
  (change) => {
    const view = renderWithProviders(
      <Composer history={["older", "newest"]} initialDraft="unsent" />,
    );
    fireEvent.keyDown(composer(), { key: "ArrowUp" });
    expect(composer()).toHaveValue("newest");
    view.rerender(
      <Composer
        sessionId={change === "session switch" ? "s2" : "s1"}
        history={change === "session switch" ? ["other", "other latest"] : ["older"]}
      />,
    );
    expect(fireEvent.keyDown(composer(), { key: "ArrowDown" })).toBe(true);
    expect(composer()).toHaveValue("newest");
    fireEvent.keyDown(composer(), { key: "ArrowUp" });
    expect(composer()).toHaveValue(change === "session switch" ? "other latest" : "older");
  },
);

it.each(["/private/clipboard/shot.png", "clipboard prose"])(
  "suppresses mixed paste %s without replacing the selected draft",
  async (clipboardText) => {
    renderWithProviders(<Composer initialDraft="existing draft" />);
    const input = composer();
    input.setSelectionRange(2, 8);
    expect(pasteImage(input, "clip", clipboardText)).toBe(false);
    expect(input).toHaveValue("existing draft");
    expect([input.selectionStart, input.selectionEnd]).toEqual([2, 8]);
    expect(await screen.findByRole("button", { name: "Remove clip.png" })).toBeInTheDocument();
    expect(
      fireEvent.paste(input, { clipboardData: { items: [], files: [], getData: () => "text" } }),
    ).toBe(true);
    fireEvent.change(input, { target: { value: "existing drafttext" } });
    expect(input).toHaveValue("existing drafttext");
  },
);

it.each([
  ["Enter", false, "followUp"],
  ["Option+Enter", true, "steer"],
] as const)("uses %s to queue in %s mode", (_, altKey, mode) => {
  const store = createTestStore();
  store.dispatch(sessionConnecting("s1"));
  store.dispatch(turnRunning("s1"));
  renderWithProviders(<Composer initialDraft="  do this next  " />, { store });
  expect(fireEvent.keyDown(composer(), { key: "Enter", altKey })).toBe(false);
  expect(sendInput).toHaveBeenCalledExactlyOnceWith(
    "s1",
    "do this next",
    undefined,
    true,
    expect.any(String),
    mode,
  );
  expect(composer()).toHaveValue("");
});

it.each(["Escape", "Edit"])(
  "%s clears the queue, restores and focuses the draft before Escape aborts",
  (gesture) => {
    const store = createTestStore();
    store.dispatch(sessionConnecting("s1"));
    store.dispatch(turnRunning("s1"));
    store.dispatch(
      queuedInputRequested({ sessionId: "s1", requestId: "q", mode: "followUp", text: "queued" }),
    );
    store.dispatch(
      inputDispositionReceived({ sessionId: "s1", requestId: "q", disposition: "queued" }),
    );
    renderWithProviders(<Composer initialDraft="my draft" />, { store });
    const edit = screen.getByRole("button", { name: "Edit queued follow-up message: queued" });
    edit.focus();
    if (gesture === "Edit") fireEvent.click(edit);
    else expect(fireEvent.keyDown(composer(), { key: "Escape" })).toBe(false);
    expect(sendAbort).not.toHaveBeenCalled();
    expect(sendRaw).toHaveBeenCalledOnce();
    const { id, type } = JSON.parse(sendRaw.mock.calls[0][1]);
    expect(type).toBe("clear_queue");
    fireEvent.keyDown(composer(), { key: "Escape" });
    expect(sendRaw).toHaveBeenCalledOnce();
    expect(sendAbort).not.toHaveBeenCalled();
    act(() =>
      store.dispatch(
        queueCleared({ sessionId: "s1", requestId: id, steering: [], followUp: ["queued"] }),
      ),
    );
    expect(composer()).toHaveValue("queued\n\nmy draft");
    expect(composer()).toHaveFocus();
    expect(store.getState().piRpc.sessions.s1.queuedInputReturn).toBeUndefined();
    fireEvent.keyDown(composer(), { key: "Escape" });
    expect(sendAbort).toHaveBeenCalledExactlyOnceWith("s1");
  },
);

it("does not cancel a pending entry with Escape; the dev Ctrl+C gesture aborts unless copying", async () => {
  const store = createTestStore();
  store.dispatch(sessionConnecting("s1"));
  store.dispatch(turnRunning("s1"));
  store.dispatch(
    queuedInputRequested({ sessionId: "s1", requestId: "q", mode: "followUp", text: "queued" }),
  );
  renderWithProviders(<Composer initialDraft="copy this" />, { store });
  fireEvent.keyDown(composer(), { key: "Escape" });
  const pressCtrlC = (selector: string) =>
    handleDevBridgeDom({ type: "press-ctrl-c-selector", selector });
  expect(await pressCtrlC(".pi-input-bar")).toMatchObject({
    ok: false,
    error: "press-ctrl-c-selector target is not a textarea",
  });
  composer().setSelectionRange(0, 4);
  await act(async () => {
    expect(await pressCtrlC(".pi-input-textarea")).toMatchObject({
      ok: true,
      isTrusted: false,
      defaultPrevented: false,
    });
  });
  expect(sendAbort).not.toHaveBeenCalled();
  composer().setSelectionRange(0, 0);
  await act(async () => {
    expect(await pressCtrlC(".pi-input-textarea")).toMatchObject({
      ok: true,
      keyDispatched: "c",
      isTrusted: false,
      defaultPrevented: true,
    });
  });
  expect(sendAbort).toHaveBeenCalledExactlyOnceWith("s1");
  expect(sendRaw).not.toHaveBeenCalled();
});

it("merges returned queue previews after the images already in the composer", async () => {
  const store = createTestStore();
  store.dispatch(sessionConnecting("s1"));
  store.dispatch(turnRunning("s1"));
  renderWithProviders(<Composer initialDraft="queued" />, { store });
  pasteImage(composer(), "queued");
  await screen.findByRole("button", { name: "Remove queued.png" });
  fireEvent.keyDown(composer(), { key: "Enter" });
  expect(screen.queryByRole("button", { name: "Remove queued.png" })).not.toBeInTheDocument();
  pasteImage(composer(), "newer");
  await screen.findByRole("button", { name: "Remove newer.png" });
  act(() =>
    store.dispatch(
      inputDispositionReceived({
        sessionId: "s1",
        requestId: sendInput.mock.calls[0][4]!,
        disposition: "queued",
      }),
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: "Edit queued follow-up message: queued" }));
  const { id } = JSON.parse(sendRaw.mock.calls[0][1]);
  act(() =>
    store.dispatch(
      queueCleared({ sessionId: "s1", requestId: id, steering: [], followUp: ["queued"] }),
    ),
  );
  expect(
    screen
      .getAllByRole("button", { name: /^Remove / })
      .map((button) => button.getAttribute("aria-label")),
  ).toEqual(["Remove newer.png", "Remove queued.png"]);
  expect(composer()).toHaveValue("queued");
  expect(deleteImage).not.toHaveBeenCalled();
});

it("queues a pasted image even before its attachment state has rendered", async () => {
  const store = createTestStore();
  store.dispatch(sessionConnecting("s1"));
  store.dispatch(turnRunning("s1"));
  renderWithProviders(<Composer initialDraft="queued" />, { store });
  await act(async () => {
    pasteImage(composer(), "queued");
    while (!vi.mocked(piRpcCreateTempImageAttachment).mock.calls.length)
      await new Promise((resolve) => setTimeout(resolve, 0));
    for (let tick = 0; tick < 20; tick += 1) await Promise.resolve();
    fireEvent.keyDown(composer(), { key: "Enter" });
  });
  expect(sendInput).toHaveBeenCalledOnce();
  expect(sendInput.mock.calls[0][2]).toEqual([
    { tempPath: "/tmp/queued.png", mimeType: "image/png" },
  ]);
});

it("cleans a prepared paste that finishes after the composer switches sessions", async () => {
  const create = vi.mocked(piRpcCreateTempImageAttachment);
  let finish!: (value: Awaited<ReturnType<typeof create>>) => void;
  create.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const view = renderWithProviders(<Composer />);
  expect(
    fireEvent.paste(composer(), {
      clipboardData: { files: [new File(["png"], "late.png", { type: "image/png" })] },
    }),
  ).toBe(false);
  await waitFor(() => expect(create).toHaveBeenCalledOnce());
  view.rerender(<Composer sessionId="s2" />);
  await act(async () =>
    finish({
      id: "late",
      name: "late.png",
      byteSize: 3,
      mimeType: "image/png",
      tempPath: "/tmp/late.png",
    }),
  );
  expect(screen.queryByRole("button", { name: "Remove late.png" })).not.toBeInTheDocument();
  expect(deleteImage).toHaveBeenCalledExactlyOnceWith("/tmp/late.png");
});
