import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useRef, useState, type KeyboardEvent } from "react";
import { usePiHarnessInputController } from "../features/session-interaction/hooks/usePiHarnessInputController";
import {
  sessionDiagnostic,
  sessionError,
  piRpcSlice,
} from "../features/session-interaction/state/piRpcSlice";
import { ActivityFeed } from "../features/session-interaction/ui/ActivityFeed";
import { derivePromptHistoryEntriesFromActivityLog } from "../features/session-interaction/domain/piPromptHistory";
import { createTestStore } from "./factories/index";
import { installResizeObserverMock, renderWithProviders } from "./test-utils";
import { useAppSelector } from "../store/hooks";

function ConnectedFeed({ sessionId }: { sessionId: string }) {
  const activityLog = useAppSelector((state) => state.piRpc.sessions[sessionId].activityLog);
  return <ActivityFeed activityLog={activityLog} isRunning={false} />;
}

const mockCreateTempImageAttachment = vi.fn();
const mockDeleteTempImageAttachment = vi.fn();
const mockSendInput = vi.fn();
const mockSendAbort = vi.fn();
const mockSendRaw = vi.fn();
type ControllerArgs = Parameters<typeof usePiHarnessInputController>[0];

vi.mock("../services/piRpc", () => ({
  piRpcGetAvailableThinkingLevels: vi.fn(async () => ({
    levels: ["off", "low", "medium", "high", "xhigh"],
  })),
  piRpcCreateTempImageAttachment: (...args: unknown[]) => mockCreateTempImageAttachment(...args),
  piRpcDeleteTempImageAttachment: (...args: unknown[]) => mockDeleteTempImageAttachment(...args),
  piRpcSendInput: (...args: unknown[]) => mockSendInput(...args),
  piRpcSendAbort: (...args: unknown[]) => mockSendAbort(...args),
  piRpcSendRaw: (...args: unknown[]) => mockSendRaw(...args),
}));

function makeKeyboardEvent(key: string, target?: HTMLTextAreaElement) {
  const textarea = target ?? document.createElement("textarea");
  const event = {
    key,
    preventDefault: vi.fn(),
    currentTarget: textarea,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
  } as unknown as KeyboardEvent<HTMLTextAreaElement> & { preventDefault: ReturnType<typeof vi.fn> };
  return event;
}

type HookProps = {
  sessionId: string;
  promptHistoryEntries: readonly string[];
  session?: ControllerArgs["session"];
};

function renderController({
  sessionId = "s1",
  initialInput = "",
  promptHistoryEntries = [],
  autocomplete = { handleAutocompleteKeyDown: vi.fn(() => false) },
  dispatch = vi.fn(),
  onPromptSubmit = vi.fn(),
  isRunning = false,
  isCompacting = false,
  canSend = true,
  session,
}: {
  sessionId?: string;
  initialInput?: string;
  promptHistoryEntries?: readonly string[];
  autocomplete?: { handleAutocompleteKeyDown: ReturnType<typeof vi.fn> };
  dispatch?: ReturnType<typeof vi.fn>;
  onPromptSubmit?: () => void;
  isRunning?: boolean;
  isCompacting?: boolean;
  canSend?: boolean;
  session?: ControllerArgs["session"];
} = {}) {
  const textarea = document.createElement("textarea");
  return renderHook(
    (props: HookProps) => {
      const [inputText, setInputText] = useState(initialInput);
      const inputRef = useRef<HTMLTextAreaElement | null>(textarea);
      const controller = usePiHarnessInputController({
        sessionId: props.sessionId,
        inputText,
        setInputText,
        inputRef,
        isRunning,
        session: props.session,
        isCompacting,
        canSend,
        onPromptSubmit,
        setIsCompacting: vi.fn(),
        setCompactionLabel: vi.fn(),
        dispatch: dispatch as unknown as ControllerArgs["dispatch"],
        autocomplete: autocomplete as unknown as ControllerArgs["autocomplete"],
        promptHistoryEntries: props.promptHistoryEntries,
        onRequestSettings: vi.fn(),
      });
      return { inputText, setInputText, inputRef, ...controller };
    },
    { initialProps: { sessionId, promptHistoryEntries, session } as HookProps },
  );
}

describe("usePiHarnessInputController", () => {
  beforeEach(() => {
    mockCreateTempImageAttachment.mockReset();
    mockDeleteTempImageAttachment.mockReset();
    mockSendInput.mockReset();
    mockSendAbort.mockReset();
    mockSendRaw.mockReset();
    mockDeleteTempImageAttachment.mockResolvedValue(true);
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: vi.fn(() => "blob:clip"),
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      value: vi.fn(),
    });
  });

  it.each([
    { initialInput: "" },
    { initialInput: "   " },
    { initialInput: "hello", canSend: false },
    { initialInput: "hello", isCompacting: true },
    { initialInput: "/settings" },
    { initialInput: "/compact" },
    { initialInput: "/name renamed" },
  ])("does not resume follow for blocked input or commands: %j", (options) => {
    const onPromptSubmit = vi.fn();
    const { result } = renderController({ ...options, onPromptSubmit });
    act(() => result.current.handleSend());
    expect(onPromptSubmit).not.toHaveBeenCalled();
    expect(mockSendInput).not.toHaveBeenCalled();
  });

  it("sends manual compact with an operation ID and retains send failure without ending unrelated work", async () => {
    const dispatch = vi.fn();
    mockSendRaw.mockRejectedValueOnce(new Error("transport unavailable"));
    const { result } = renderController({ initialInput: "/compact", dispatch });
    await act(async () => result.current.handleSend());
    expect(JSON.parse(mockSendRaw.mock.calls[0][1])).toEqual({
      type: "compact",
      id: expect.any(String),
    });
    expect(dispatch).toHaveBeenCalledWith(
      sessionDiagnostic({
        sessionId: "s1",
        message: "Failed to compact context: transport unavailable",
      }),
    );
    expect(dispatch.mock.calls.some(([action]) => action.type === "piRpc/sessionError")).toBe(
      false,
    );
  });

  it("resumes follow before recording/sending once, retaining later transport failure", async () => {
    const onPromptSubmit = vi.fn();
    const dispatch = vi.fn();
    mockSendInput.mockRejectedValueOnce(new Error("transport unavailable"));
    const { result } = renderController({ initialInput: "hello", onPromptSubmit, dispatch });
    await act(async () => {
      result.current.handleSend();
    });
    expect(onPromptSubmit).toHaveBeenCalledTimes(1);
    expect(onPromptSubmit.mock.invocationCallOrder[0]).toBeLessThan(
      dispatch.mock.invocationCallOrder[0],
    );
    expect(onPromptSubmit.mock.invocationCallOrder[0]).toBeLessThan(
      mockSendInput.mock.invocationCallOrder[0],
    );
    expect(mockSendInput).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith(
      sessionError({ sessionId: "s1", message: "Failed to send Pi input: transport unavailable" }),
    );
  });

  it("navigates multiple context-derived prompts with ArrowUp and ArrowDown", () => {
    const { result } = renderController({
      promptHistoryEntries: ["first prompt", "second prompt", "third prompt"],
    });

    act(() => {
      result.current.handleKeyDown(makeKeyboardEvent("ArrowUp"));
    });
    expect(result.current.inputText).toBe("third prompt");

    act(() => {
      result.current.handleKeyDown(makeKeyboardEvent("ArrowUp"));
    });
    expect(result.current.inputText).toBe("second prompt");

    act(() => {
      result.current.handleKeyDown(makeKeyboardEvent("ArrowDown"));
    });
    expect(result.current.inputText).toBe("third prompt");

    act(() => {
      result.current.handleKeyDown(makeKeyboardEvent("ArrowDown"));
    });
    expect(result.current.inputText).toBe("");
  });

  it("does not move a replacement textarea when history's queued caret update runs", () => {
    let frame: FrameRequestCallback | undefined;
    const requestFrame = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((callback) => {
        frame = callback;
        return 1;
      });
    try {
      const { result } = renderController({ promptHistoryEntries: ["history"] });
      act(() => result.current.handleKeyDown(makeKeyboardEvent("ArrowUp")));
      const replacement = document.createElement("textarea");
      replacement.value = "replacement draft";
      replacement.setSelectionRange(2, 2);
      result.current.inputRef.current = replacement;
      expect(frame).toBeDefined();
      act(() => frame!(0));
      expect([replacement.selectionStart, replacement.selectionEnd]).toEqual([2, 2]);
    } finally {
      requestFrame.mockRestore();
    }
  });

  it("recalls supplied activity-context history after controller remount", () => {
    const promptHistoryEntries = ["first prompt", "second prompt"];
    const firstController = renderController({ promptHistoryEntries });
    act(() => {
      firstController.result.current.handleKeyDown(makeKeyboardEvent("ArrowUp"));
    });
    expect(firstController.result.current.inputText).toBe("second prompt");
    firstController.unmount();

    const remountedController = renderController({ promptHistoryEntries });
    act(() => {
      remountedController.result.current.handleKeyDown(makeKeyboardEvent("ArrowUp"));
    });
    expect(remountedController.result.current.inputText).toBe("second prompt");
  });

  it("restores an unsent draft when ArrowDown exits prompt history", () => {
    const { result } = renderController({ promptHistoryEntries: ["already sent"] });

    act(() => {
      result.current.setInputText("unsent draft");
    });
    act(() => {
      result.current.handleKeyDown(makeKeyboardEvent("ArrowUp"));
    });
    expect(result.current.inputText).toBe("already sent");

    act(() => {
      result.current.handleKeyDown(makeKeyboardEvent("ArrowDown"));
    });
    expect(result.current.inputText).toBe("unsent draft");
  });

  it("preserves native ArrowUp movement inside later lines of multiline drafts", () => {
    const textarea = document.createElement("textarea");
    const autocomplete = { handleAutocompleteKeyDown: vi.fn(() => false) };
    const { result } = renderHook(() => {
      const [inputText, setInputText] = useState("");
      const inputRef = useRef<HTMLTextAreaElement | null>(textarea);
      const controller = usePiHarnessInputController({
        sessionId: "s1",
        inputText,
        setInputText,
        inputRef,
        isRunning: false,
        isCompacting: false,
        setIsCompacting: vi.fn(),
        setCompactionLabel: vi.fn(),
        dispatch: vi.fn() as unknown as ControllerArgs["dispatch"],
        autocomplete: autocomplete as unknown as ControllerArgs["autocomplete"],
        promptHistoryEntries: ["already sent"],
        onRequestSettings: vi.fn(),
      });
      return { inputText, setInputText, ...controller };
    });

    act(() => {
      result.current.setInputText("first line\nsecond line");
    });

    textarea.value = "first line\nsecond line";
    textarea.selectionStart = textarea.value.length;
    textarea.selectionEnd = textarea.value.length;
    const event = makeKeyboardEvent("ArrowUp", textarea);
    act(() => {
      result.current.handleKeyDown(event);
    });

    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(result.current.inputText).toBe("first line\nsecond line");
  });

  it("sends edited recalled text and uses the updated activity context as newest history", () => {
    const dispatch = vi.fn();
    const { result, rerender } = renderController({ dispatch });

    act(() => {
      result.current.setInputText("original prompt");
    });
    act(() => {
      result.current.handleSend();
    });
    rerender({ sessionId: "s1", promptHistoryEntries: ["original prompt"] });
    act(() => {
      result.current.handleKeyDown(makeKeyboardEvent("ArrowUp"));
    });
    act(() => {
      result.current.setInputText("edited prompt");
    });
    act(() => {
      result.current.handleSend();
    });
    rerender({ sessionId: "s1", promptHistoryEntries: ["original prompt", "edited prompt"] });
    act(() => {
      result.current.handleKeyDown(makeKeyboardEvent("ArrowUp"));
    });

    expect(mockSendInput).toHaveBeenNthCalledWith(
      1,
      "s1",
      "original prompt",
      undefined,
      true,
      expect.any(String),
    );
    expect(mockSendInput).toHaveBeenNthCalledWith(
      2,
      "s1",
      "edited prompt",
      undefined,
      true,
      expect.any(String),
    );
    const firstId = mockSendInput.mock.calls[0][4];
    const secondId = mockSendInput.mock.calls[1][4];
    expect(firstId).not.toBe("");
    expect(secondId).not.toBe("");
    expect(secondId).not.toBe(firstId);
    expect(result.current.inputText).toBe("edited prompt");
  });

  it("surfaces immediate Pi input send rejection as a session error", async () => {
    const dispatch = vi.fn();
    mockSendInput.mockRejectedValueOnce(new Error("Codex error: The usage limit has been reached"));
    const { result } = renderController({ initialInput: "hello", dispatch });

    await act(async () => {
      result.current.handleSend();
      await Promise.resolve();
    });

    expect(dispatch).toHaveBeenCalledWith(
      sessionError({
        sessionId: "s1",
        message: "Failed to send Pi input: Codex error: The usage limit has been reached",
      }),
    );
  });

  it("keeps prompt history isolated when the session id changes", () => {
    const { result, rerender } = renderController({
      sessionId: "s1",
      promptHistoryEntries: ["session one prompt"],
    });

    rerender({ sessionId: "s2", promptHistoryEntries: [] });
    const event = makeKeyboardEvent("ArrowUp");
    act(() => {
      result.current.handleKeyDown(event);
    });

    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(result.current.inputText).toBe("");
  });

  it("lets active slash-command autocomplete own ArrowUp for non-empty drafts", () => {
    const autocomplete = {
      handleAutocompleteKeyDown: vi.fn(() => true),
    };
    const { result } = renderController({
      initialInput: "/m",
      promptHistoryEntries: ["prior prompt"],
      autocomplete,
    });

    const event = makeKeyboardEvent("ArrowUp");
    act(() => {
      result.current.handleKeyDown(event);
    });

    expect(autocomplete.handleAutocompleteKeyDown).toHaveBeenCalled();
    expect(result.current.inputText).toBe("/m");
  });

  it("routes login and logout slash commands to the GUI auth callback without sending prompts", () => {
    const onAuthCommand = vi.fn();
    const { result } = renderHook(() => {
      const [inputText, setInputText] = useState("/login anthropic");
      const inputRef = useRef<HTMLTextAreaElement | null>(document.createElement("textarea"));
      const controller = usePiHarnessInputController({
        sessionId: "s1",
        inputText,
        setInputText,
        inputRef,
        isRunning: false,
        isCompacting: false,
        setIsCompacting: vi.fn(),
        setCompactionLabel: vi.fn(),
        dispatch: vi.fn() as unknown as ControllerArgs["dispatch"],
        autocomplete: {
          handleAutocompleteKeyDown: vi.fn(() => false),
        } as unknown as ControllerArgs["autocomplete"],
        promptHistoryEntries: [],
        onRequestSettings: vi.fn(),
        onAuthCommand,
      });
      return { inputText, setInputText, ...controller };
    });

    act(() => {
      result.current.handleSend();
    });
    act(() => {
      result.current.setInputText("/logout");
    });
    act(() => {
      result.current.handleSend();
    });

    expect(onAuthCommand).toHaveBeenNthCalledWith(1, { mode: "login", providerRef: "anthropic" });
    expect(onAuthCommand).toHaveBeenNthCalledWith(2, { mode: "logout" });
    expect(mockSendInput).not.toHaveBeenCalled();
  });

  it("recalls context history on empty-entry ArrowUp before stale autocomplete can consume it", () => {
    const autocomplete = {
      handleAutocompleteKeyDown: vi.fn(() => true),
    };
    const { result } = renderController({
      promptHistoryEntries: ["repeat this message"],
      autocomplete,
    });

    const event = makeKeyboardEvent("ArrowUp");
    act(() => {
      result.current.handleKeyDown(event);
    });

    expect(event.preventDefault).toHaveBeenCalled();
    expect(autocomplete.handleAutocompleteKeyDown).not.toHaveBeenCalled();
    expect(result.current.inputText).toBe("repeat this message");
  });

  it.each(["/private/clipboard/shot.png", "clipboard prose"])(
    "suppresses mixed image paste %s without replacing selected draft text",
    async (clipboardText) => {
      mockCreateTempImageAttachment.mockResolvedValueOnce({
        id: "image",
        name: "clip.png",
        mimeType: "image/png",
        byteSize: 3,
        tempPath: "/tmp/pivan/clip.png",
      });
      function Composer() {
        const [inputText, setInputText] = useState("existing draft");
        const inputRef = useRef<HTMLTextAreaElement | null>(null);
        const controller = usePiHarnessInputController({
          sessionId: "s1",
          inputText,
          setInputText,
          inputRef,
          isRunning: false,
          isCompacting: false,
          setIsCompacting: vi.fn(),
          setCompactionLabel: vi.fn(),
          dispatch: vi.fn(),
          autocomplete: {
            handleAutocompleteKeyDown: vi.fn(() => false),
          } as unknown as ControllerArgs["autocomplete"],
          promptHistoryEntries: [],
          onRequestSettings: vi.fn(),
        });
        return (
          <textarea
            aria-label="composer"
            ref={inputRef}
            value={inputText}
            onChange={(event) => setInputText(event.target.value)}
            onPaste={controller.handlePaste}
          />
        );
      }
      const view = render(<Composer />);
      const input = screen.getByLabelText<HTMLTextAreaElement>("composer");
      input.setSelectionRange(2, 8);
      const file = new File(["png"], "clip.png", { type: "image/png" });
      const accepted = fireEvent.paste(input, {
        clipboardData: {
          items: [{ kind: "file", type: file.type, getAsFile: () => file }],
          files: [file],
          getData: () => clipboardText,
        },
      });
      if (accepted) fireEvent.change(input, { target: { value: clipboardText } });
      expect(accepted).toBe(false);
      expect(input.value).toBe("existing draft");
      expect(input.selectionStart).toBe(2);
      await waitFor(() => expect(mockCreateTempImageAttachment).toHaveBeenCalledOnce());
      expect(
        fireEvent.paste(input, { clipboardData: { items: [], files: [], getData: () => "text" } }),
      ).toBe(true);
      fireEvent.change(input, { target: { value: "existing drafttext" } });
      expect(input.value).toBe("existing drafttext");
      view.unmount();
    },
  );

  it("disposes partial and late paste preparations without crossing sessions", async () => {
    let complete!: (value: unknown) => void;
    mockCreateTempImageAttachment.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    const { result, rerender } = renderController();
    const file = new File(["png"], "clip.png", { type: "image/png" });
    const event = {
      preventDefault: vi.fn(),
      nativeEvent: {
        clipboardData: {
          items: [{ kind: "file", type: file.type, getAsFile: () => file }],
          files: [],
        },
      },
    };
    act(() => result.current.handlePaste(event as never));
    expect(event.preventDefault).toHaveBeenCalledOnce();
    await waitFor(() => expect(mockCreateTempImageAttachment).toHaveBeenCalledOnce());
    rerender({ sessionId: "s2", promptHistoryEntries: [] });
    await act(async () =>
      complete({ id: "late", tempPath: "/tmp/late.png", mimeType: "image/png", byteSize: 3 }),
    );
    expect(result.current.pendingImageAttachments).toEqual([]);
    expect(mockDeleteTempImageAttachment).toHaveBeenCalledWith("/tmp/late.png");

    mockCreateTempImageAttachment.mockResolvedValueOnce({
      id: "partial",
      tempPath: "/tmp/partial.png",
      mimeType: "image/png",
      byteSize: 3,
    });
    mockCreateTempImageAttachment.mockRejectedValueOnce(new Error("preparation failed"));
    act(() =>
      result.current.handlePaste({
        preventDefault: vi.fn(),
        nativeEvent: {
          clipboardData: {
            files: [file, new File(["other"], "second.png", { type: "image/png" })],
          },
        },
      } as never),
    );
    await waitFor(() =>
      expect(mockDeleteTempImageAttachment).toHaveBeenCalledWith("/tmp/partial.png"),
    );
    expect(result.current.pendingImageAttachments).toEqual([]);
  });

  it.each([
    { pasted: 1, removed: 0 },
    { pasted: 2, removed: 0 },
    { pasted: 3, removed: 1 },
    { pasted: 1, removed: 1 },
  ])(
    "connects submitted counts to the originating store/feed without changing recall: %j",
    async ({ pasted, removed }) => {
      installResizeObserverMock();
      const store = createTestStore();
      store.dispatch(piRpcSlice.actions.sessionConnecting("s1"));
      store.dispatch(piRpcSlice.actions.sessionConnecting("s2"));
      const { result, rerender } = renderController({
        initialInput: "Describe these images",
        dispatch: store.dispatch as unknown as ReturnType<typeof vi.fn>,
      });
      const feed = renderWithProviders(<ConnectedFeed sessionId="s1" />, { store });
      for (let i = 0; i < pasted; i++) {
        mockCreateTempImageAttachment.mockResolvedValueOnce({
          id: `img-${i}`,
          tempPath: `/tmp/clip-${i}.png`,
          mimeType: "image/png",
          byteSize: 3,
        });
        act(() =>
          result.current.handlePaste({
            preventDefault: vi.fn(),
            nativeEvent: {
              clipboardData: { files: [new File(["png"], "clip.png", { type: "image/png" })] },
            },
          } as never),
        );
        await waitFor(() => expect(result.current.pendingImageAttachments).toHaveLength(i + 1));
      }
      for (let i = 0; i < removed; i++)
        act(() => result.current.handleRemoveImageAttachment(`img-${i}`));
      const submitted = pasted - removed;
      await act(async () => result.current.handleSend());
      expect(result.current.pendingImageAttachments).toEqual([]);
      expect(screen.getByText("Describe these images")).toBeInTheDocument();
      expect(feed.container.querySelectorAll(".pi-entry-image-count")).toHaveLength(
        submitted ? 1 : 0,
      );
      if (submitted)
        expect(
          screen.getByText(`${submitted} ${submitted === 1 ? "image" : "images"} attached`),
        ).toBeInTheDocument();
      expect(mockSendInput).toHaveBeenLastCalledWith(
        "s1",
        "Describe these images",
        submitted
          ? Array.from({ length: submitted }, (_, i) => ({
              tempPath: `/tmp/clip-${i + removed}.png`,
              mimeType: "image/png",
            }))
          : undefined,
        true,
        expect.any(String),
      );
      const firstEntry = store.getState().piRpc.sessions.s1.activityLog[0];
      expect(
        derivePromptHistoryEntriesFromActivityLog(store.getState().piRpc.sessions.s1.activityLog),
      ).toEqual(["Describe these images"]);
      await waitFor(() => expect(mockDeleteTempImageAttachment).toHaveBeenCalledTimes(pasted));

      rerender({ sessionId: "s2", promptHistoryEntries: [] });
      act(() => result.current.setInputText("Text in another session"));
      await act(async () => result.current.handleSend());
      expect(store.getState().piRpc.sessions.s2.activityLog[0]).not.toHaveProperty("imageCount");
      expect(store.getState().piRpc.sessions.s1.activityLog[0]).toEqual(firstEntry);
      rerender({ sessionId: "s1", promptHistoryEntries: [] });
      act(() => result.current.setInputText("Later text-only message"));
      await act(async () => result.current.handleSend());
      expect(screen.getByText("Later text-only message")).toBeInTheDocument();
      expect(feed.container.querySelectorAll(".pi-entry-image-count")).toHaveLength(
        submitted ? 1 : 0,
      );
      expect(store.getState().piRpc.sessions.s1.activityLog[1]).not.toHaveProperty("imageCount");
    },
  );

  it("sends all remaining questionnaire images once and leaves a subsequent text send image-free", async () => {
    const { result } = renderController({ initialInput: "later" });
    for (const id of ["one", "two", "removed"]) {
      mockCreateTempImageAttachment.mockResolvedValueOnce({
        id,
        tempPath: `/tmp/${id}.png`,
        mimeType: "image/png",
        byteSize: 3,
      });
      act(() =>
        result.current.handlePaste({
          preventDefault: vi.fn(),
          nativeEvent: {
            clipboardData: { files: [new File(["png"], "clip.png", { type: "image/png" })] },
          },
        } as never),
      );
      await waitFor(() =>
        expect(result.current.pendingImageAttachments.some((image) => image.id === id)).toBe(true),
      );
    }
    act(() => result.current.handleRemoveImageAttachment("removed"));
    await act(async () => result.current.handleQuestionnaireAnswers("answers"));
    expect(mockSendInput).toHaveBeenNthCalledWith(
      1,
      "s1",
      "answers",
      [
        { tempPath: "/tmp/one.png", mimeType: "image/png" },
        { tempPath: "/tmp/two.png", mimeType: "image/png" },
      ],
      true,
      expect.any(String),
    );
    await act(async () => result.current.handleSend());
    expect(mockSendInput).toHaveBeenNthCalledWith(
      2,
      "s1",
      "later",
      undefined,
      true,
      expect.any(String),
    );
  });

  it.each([{ canSend: false }, { isRunning: true }, { isCompacting: true }, {}])(
    "does not consume questionnaire images when guarded or blank: %j",
    async (options) => {
      mockCreateTempImageAttachment.mockResolvedValueOnce({
        id: "img",
        tempPath: "/tmp/img.png",
        mimeType: "image/png",
        byteSize: 3,
      });
      const { result } = renderController(options);
      act(() =>
        result.current.handlePaste({
          preventDefault: vi.fn(),
          nativeEvent: {
            clipboardData: { files: [new File(["png"], "clip.png", { type: "image/png" })] },
          },
        } as never),
      );
      await waitFor(() => expect(result.current.pendingImageAttachments).toHaveLength(1));
      act(() =>
        result.current.handleQuestionnaireAnswers(Object.keys(options).length ? "answer" : "  "),
      );
      expect(mockSendInput).not.toHaveBeenCalled();
      expect(result.current.pendingImageAttachments).toHaveLength(1);
      expect(mockDeleteTempImageAttachment).not.toHaveBeenCalled();
    },
  );

  it.each(["resolve", "reject"] as const)(
    "cleans only the submitted questionnaire snapshot after transport %s",
    async (settlement) => {
      let settle!: () => void;
      mockSendInput.mockImplementationOnce(
        () =>
          new Promise<void>((resolve, reject) => {
            settle = () =>
              settlement === "resolve" ? resolve() : reject(new Error("unavailable"));
          }),
      );
      const dispatch = vi.fn();
      const { result } = renderController({ initialInput: "keep draft", dispatch });
      for (const id of ["first", "removed", "later"]) {
        mockCreateTempImageAttachment.mockResolvedValueOnce({
          id,
          tempPath: `/tmp/${id}.png`,
          mimeType: "image/png",
          byteSize: 3,
        });
      }
      const paste = () =>
        act(() =>
          result.current.handlePaste({
            preventDefault: vi.fn(),
            nativeEvent: {
              clipboardData: { files: [new File(["png"], "clip.png", { type: "image/png" })] },
            },
          } as never),
        );
      paste();
      await waitFor(() => expect(result.current.pendingImageAttachments).toHaveLength(1));
      paste();
      await waitFor(() => expect(result.current.pendingImageAttachments).toHaveLength(2));
      act(() => result.current.handleRemoveImageAttachment("removed"));
      act(() => result.current.handleQuestionnaireAnswers(" /answer "));
      expect(result.current.inputText).toBe("keep draft");
      expect(mockSendInput).toHaveBeenCalledWith(
        "s1",
        "/answer",
        [{ tempPath: "/tmp/first.png", mimeType: "image/png" }],
        true,
        expect.any(String),
      );
      expect(mockDeleteTempImageAttachment).not.toHaveBeenCalledWith("/tmp/first.png");
      paste();
      await waitFor(() => expect(result.current.pendingImageAttachments).toHaveLength(1));
      await act(async () => settle());
      await waitFor(() =>
        expect(mockDeleteTempImageAttachment).toHaveBeenCalledWith("/tmp/first.png"),
      );
      expect(mockDeleteTempImageAttachment).not.toHaveBeenCalledWith("/tmp/later.png");
      expect(result.current.pendingImageAttachments[0].id).toBe("later");
      if (settlement === "reject")
        expect(dispatch).toHaveBeenCalledWith(
          sessionError({ sessionId: "s1", message: "Failed to send Pi input: unavailable" }),
        );
    },
  );

  it("attaches pasted images and sends an image-only prompt", async () => {
    mockCreateTempImageAttachment.mockResolvedValueOnce({
      id: "img-1",
      name: "clip.png",
      mimeType: "image/png",
      byteSize: 3,
      tempPath: "/tmp/pivan/clip.png",
    });
    const onPromptSubmit = vi.fn();
    const { result } = renderController({ onPromptSubmit });
    const file = new File(["abc"], "clip.png", { type: "image/png" });

    act(() => {
      result.current.handlePaste({
        preventDefault: vi.fn(),
        nativeEvent: {
          clipboardData: {
            items: [{ kind: "file", type: "image/png", getAsFile: () => file }],
            files: [],
          },
        },
      } as never);
    });

    await waitFor(() => expect(result.current.pendingImageAttachments).toHaveLength(1));

    act(() => {
      result.current.handleSend();
    });
    await waitFor(() =>
      expect(mockSendInput).toHaveBeenCalledWith(
        "s1",
        "",
        [{ tempPath: "/tmp/pivan/clip.png", mimeType: "image/png" }],
        true,
        expect.any(String),
      ),
    );
    await waitFor(() =>
      expect(mockDeleteTempImageAttachment).toHaveBeenCalledWith("/tmp/pivan/clip.png"),
    );
    expect(onPromptSubmit).toHaveBeenCalledTimes(1);
  });

  it("blocks slash commands while image attachments are pending without dropping them", async () => {
    const dispatch = vi.fn();
    mockCreateTempImageAttachment.mockResolvedValueOnce({
      id: "img-1",
      name: "clip.png",
      mimeType: "image/png",
      byteSize: 3,
      tempPath: "/tmp/pivan/clip.png",
    });
    const { result } = renderController({ dispatch });
    const file = new File(["abc"], "clip.png", { type: "image/png" });

    act(() => {
      result.current.handlePaste({
        preventDefault: vi.fn(),
        nativeEvent: {
          clipboardData: {
            items: [{ kind: "file", type: "image/png", getAsFile: () => file }],
            files: [],
          },
        },
      } as never);
    });
    await waitFor(() => expect(result.current.pendingImageAttachments).toHaveLength(1));

    act(() => {
      result.current.setInputText("/name Smoke");
    });
    act(() => {
      result.current.handleSend();
    });

    expect(mockSendRaw).not.toHaveBeenCalled();
    expect(mockSendInput).not.toHaveBeenCalled();
    expect(result.current.pendingImageAttachments).toHaveLength(1);
    expect(dispatch).toHaveBeenCalledWith(
      sessionError({
        sessionId: "s1",
        message: "Remove pasted image attachments before running a slash command.",
        quiet: true,
      }),
    );
  });

  describe("queueing while a turn runs", () => {
    const keyEvent = (key: string, extra: Partial<KeyboardEvent> = {}) =>
      ({ ...makeKeyboardEvent(key), ...extra }) as unknown as KeyboardEvent<HTMLTextAreaElement>;
    const queuedSession = (status: "pending" | "queued" | "cancelling" = "queued") => ({
      queuedInput: { requestId: "q1", mode: "followUp" as const, text: "later", status },
    });

    it("Enter queues a follow-up and Option+Enter queues steering, without recording input", () => {
      const dispatch = vi.fn();
      mockSendInput.mockResolvedValue(undefined);
      const first = renderController({
        initialInput: "  do this next  ",
        isRunning: true,
        dispatch,
      });
      act(() => first.result.current.handleKeyDown(keyEvent("Enter")));
      expect(mockSendInput).toHaveBeenLastCalledWith(
        "s1",
        "do this next",
        undefined,
        true,
        expect.any(String),
        "followUp",
      );
      expect(first.result.current.inputText).toBe("");

      const second = renderController({ initialInput: "change course", isRunning: true, dispatch });
      act(() => second.result.current.handleKeyDown(keyEvent("Enter", { altKey: true })));
      expect(mockSendInput).toHaveBeenLastCalledWith(
        "s1",
        "change course",
        undefined,
        true,
        expect.any(String),
        "steer",
      );
      const types = dispatch.mock.calls.map(([action]) => (action as { type: string }).type);
      expect(types.filter((type) => type.endsWith("queuedInputRequested"))).toHaveLength(2);
      expect(types.some((type) => /userInputSent|promptSubmitted/.test(type))).toBe(false);
    });

    it("refuses a second message with a quiet hint and keeps the draft", () => {
      const { result } = renderController({
        initialInput: "another",
        isRunning: true,
        session: queuedSession(),
      });
      act(() => result.current.handleKeyDown(keyEvent("Enter")));
      expect(mockSendInput).not.toHaveBeenCalled();
      expect(result.current.inputText).toBe("another");
      expect(result.current.inputBarState.queue.notice).toMatch(/already queued/);
    });

    it("keeps refusing attachments, slash commands and compaction while busy", () => {
      for (const options of [
        { initialInput: "/settings", isRunning: true },
        { initialInput: "/compact", isRunning: true },
        { initialInput: "hello", isRunning: true, isCompacting: true },
        { initialInput: "hello", isRunning: true, canSend: false },
        { initialInput: "   ", isRunning: true },
      ]) {
        const { result } = renderController(options);
        act(() => result.current.handleSend());
        expect(result.current.inputText).toBe(options.initialInput);
      }
      expect(mockSendInput).not.toHaveBeenCalled();
      expect(mockSendRaw).not.toHaveBeenCalled();
    });

    it("first Esc sends clear_queue without aborting; the next Esc aborts", () => {
      const dispatch = vi.fn();
      mockSendRaw.mockResolvedValue(undefined);
      const queued = renderController({ isRunning: true, dispatch, session: queuedSession() });
      const event = keyEvent("Escape");
      act(() => queued.result.current.handleKeyDown(event));
      expect(event.preventDefault).toHaveBeenCalled();
      expect(JSON.parse(mockSendRaw.mock.calls[0][1] as string)).toMatchObject({
        type: "clear_queue",
      });
      expect(mockSendAbort).not.toHaveBeenCalled();

      const none = renderController({ isRunning: true, dispatch });
      act(() => none.result.current.handleKeyDown(keyEvent("Escape")));
      expect(mockSendAbort).toHaveBeenCalledWith("s1");
    });

    it("Esc while the message is still pending or cancelling neither cancels nor aborts", () => {
      for (const status of ["pending", "cancelling"] as const) {
        const { result } = renderController({ isRunning: true, session: queuedSession(status) });
        act(() => result.current.handleKeyDown(keyEvent("Escape")));
      }
      expect(mockSendRaw).not.toHaveBeenCalled();
      expect(mockSendAbort).not.toHaveBeenCalled();
    });

    it("Edit shares the cancel path", () => {
      mockSendRaw.mockResolvedValue(undefined);
      const { result } = renderController({ isRunning: true, session: queuedSession() });
      act(() => {
        result.current.inputBarState.queue.cancelQueued();
      });
      expect(JSON.parse(mockSendRaw.mock.calls[0][1] as string).type).toBe("clear_queue");
    });

    it("Ctrl+C still aborts while a message is queued", () => {
      const { result } = renderController({ isRunning: true, session: queuedSession() });
      act(() => result.current.handleKeyDown(keyEvent("c", { ctrlKey: true })));
      expect(mockSendAbort).toHaveBeenCalledWith("s1");
      expect(mockSendRaw).not.toHaveBeenCalled();
    });

    it("restores returned text first and keeps an existing draft below it", () => {
      const dispatch = vi.fn();
      const { result, rerender } = renderController({ initialInput: "draft", dispatch });
      expect(result.current.inputText).toBe("draft");
      const withReturn = renderController({
        initialInput: "my draft",
        dispatch,
        session: { queuedInputReturn: { id: 1, text: "queued text" } },
      });
      expect(withReturn.result.current.inputText).toBe("queued text\n\nmy draft");
      expect(
        dispatch.mock.calls.some(([action]) =>
          (action as { type: string }).type.endsWith("queuedInputReturnConsumed"),
        ),
      ).toBe(true);
      const empty = renderController({
        dispatch,
        session: { queuedInputReturn: { id: 2, text: "only text" } },
      });
      expect(empty.result.current.inputText).toBe("only text");
      void rerender;
    });

    describe("with pasted images", () => {
      const png = (id: string) => ({
        id,
        tempPath: `/tmp/${id}.png`,
        mimeType: "image/png",
        byteSize: 3,
        name: `${id}.png`,
      });

      async function pasteImages(
        result: ReturnType<typeof renderController>["result"],
        ...ids: string[]
      ) {
        for (const id of ids) {
          mockCreateTempImageAttachment.mockResolvedValueOnce(png(id));
          act(() =>
            result.current.handlePaste({
              preventDefault: vi.fn(),
              nativeEvent: {
                clipboardData: { files: [new File(["png"], `${id}.png`, { type: "image/png" })] },
              },
            } as never),
          );
          await waitFor(() =>
            expect(result.current.pendingImageAttachments.some((item) => item.id === id)).toBe(
              true,
            ),
          );
        }
      }

      const queuedWith = (imageCount?: number) => ({
        queuedInput: {
          requestId: "q1",
          mode: "followUp" as const,
          text: "look",
          status: "queued" as const,
          ...(imageCount ? { imageCount } : {}),
        },
      });

      it.each([
        ["Enter", {}, "followUp"],
        ["Option+Enter", { altKey: true }, "steer"],
      ] as const)(
        "%s queues text with its images, hands them to the entry and keeps the files",
        async (_label, extra, mode) => {
          const dispatch = vi.fn();
          mockSendInput.mockResolvedValue(undefined);
          const { result } = renderController({ initialInput: "look", isRunning: true, dispatch });
          await pasteImages(result, "a", "b");

          act(() => result.current.handleKeyDown(keyEvent("Enter", extra)));

          expect(mockSendInput).toHaveBeenCalledWith(
            "s1",
            "look",
            [
              { tempPath: "/tmp/a.png", mimeType: "image/png" },
              { tempPath: "/tmp/b.png", mimeType: "image/png" },
            ],
            true,
            expect.any(String),
            mode,
          );
          expect(dispatch).toHaveBeenCalledWith(
            expect.objectContaining({
              type: expect.stringMatching(/queuedInputRequested$/),
              payload: expect.objectContaining({ imageCount: 2, text: "look", mode }),
            }),
          );
          expect(result.current.inputText).toBe("");
          expect(result.current.pendingImageAttachments).toEqual([]);
          expect(mockDeleteTempImageAttachment).not.toHaveBeenCalled();
        },
      );

      it("queues an image-only message with empty text", async () => {
        mockSendInput.mockResolvedValue(undefined);
        const { result } = renderController({ isRunning: true });
        await pasteImages(result, "only");

        act(() => result.current.handleSend(undefined, "steer"));

        expect(mockSendInput).toHaveBeenCalledWith(
          "s1",
          "",
          [{ tempPath: "/tmp/only.png", mimeType: "image/png" }],
          true,
          expect.any(String),
          "steer",
        );
        expect(mockDeleteTempImageAttachment).not.toHaveBeenCalled();
      });

      it("refuses a slash command with images, keeping both, and explains why", async () => {
        const dispatch = vi.fn();
        const { result } = renderController({
          initialInput: "/settings",
          isRunning: true,
          dispatch,
        });
        await pasteImages(result, "a");

        act(() => result.current.handleSend());

        expect(mockSendInput).not.toHaveBeenCalled();
        expect(result.current.pendingImageAttachments).toHaveLength(1);
        expect(result.current.inputText).toBe("/settings");
        expect(dispatch).toHaveBeenCalledWith(
          sessionError({
            sessionId: "s1",
            message: "Remove pasted image attachments before running a slash command.",
            quiet: true,
          }),
        );
      });

      it("keeps the composer images when a message is already queued", async () => {
        const { result } = renderController({
          initialInput: "second",
          isRunning: true,
          session: queuedWith(),
        });
        await pasteImages(result, "a");

        act(() => result.current.handleSend());

        expect(mockSendInput).not.toHaveBeenCalled();
        expect(result.current.pendingImageAttachments).toHaveLength(1);
        expect(mockDeleteTempImageAttachment).not.toHaveBeenCalled();
      });

      async function queueOneImage(extra: { dispatch?: ReturnType<typeof vi.fn> } = {}) {
        mockSendInput.mockResolvedValue(undefined);
        const view = renderController({ initialInput: "look", isRunning: true, ...extra });
        await pasteImages(view.result, "a");
        act(() => view.result.current.handleSend());
        const requestId = mockSendInput.mock.calls[0][4] as string;
        const queuedSession = {
          queuedInput: {
            requestId,
            mode: "followUp" as const,
            text: "look",
            imageCount: 1,
            status: "queued" as const,
          },
        };
        view.rerender({ sessionId: "s1", promptHistoryEntries: [], session: queuedSession });
        return { ...view, requestId };
      }

      it("returns the images to the composer when the entry comes back, never deleting them", async () => {
        const { result, rerender, requestId } = await queueOneImage();

        rerender({
          sessionId: "s1",
          promptHistoryEntries: [],
          session: { queuedInputReturn: { id: 1, text: "look", requestId } },
        });

        await waitFor(() => expect(result.current.pendingImageAttachments).toHaveLength(1));
        expect(result.current.pendingImageAttachments[0].tempPath).toBe("/tmp/a.png");
        expect(result.current.inputText).toBe("look");
        expect(mockDeleteTempImageAttachment).not.toHaveBeenCalled();
      });

      it("adds returned images to those already in the composer", async () => {
        const { result, rerender, requestId } = await queueOneImage();
        await pasteImages(result, "newer");

        rerender({
          sessionId: "s1",
          promptHistoryEntries: [],
          session: { queuedInputReturn: { id: 1, text: "look", requestId } },
        });

        await waitFor(() => expect(result.current.pendingImageAttachments).toHaveLength(2));
        expect(result.current.pendingImageAttachments.map((item) => item.id)).toEqual([
          "newer",
          "a",
        ]);
      });

      it("deletes the files exactly once when the message is delivered", async () => {
        const { rerender } = await queueOneImage();

        rerender({ sessionId: "s1", promptHistoryEntries: [], session: {} });
        await waitFor(() =>
          expect(mockDeleteTempImageAttachment).toHaveBeenCalledWith("/tmp/a.png"),
        );
        rerender({ sessionId: "s1", promptHistoryEntries: [], session: {} });
        rerender({ sessionId: "s1", promptHistoryEntries: [], session: queuedWith() });
        rerender({ sessionId: "s1", promptHistoryEntries: [], session: {} });
        expect(mockDeleteTempImageAttachment).toHaveBeenCalledTimes(1);
      });

      it("returns the images when the send is rejected", async () => {
        mockSendInput.mockRejectedValueOnce(new Error("transport down"));
        const dispatch = vi.fn();
        const { result, rerender } = renderController({
          initialInput: "look",
          isRunning: true,
          dispatch,
        });
        await pasteImages(result, "a");
        act(() => result.current.handleSend());
        const requestId = mockSendInput.mock.calls[0][4] as string;
        await waitFor(() =>
          expect(
            dispatch.mock.calls.some(([action]) =>
              (action as { type: string }).type.endsWith("queuedInputRejected"),
            ),
          ).toBe(true),
        );

        rerender({
          sessionId: "s1",
          promptHistoryEntries: [],
          session: { queuedInputReturn: { id: 1, text: "look", requestId } },
        });

        await waitFor(() => expect(result.current.pendingImageAttachments).toHaveLength(1));
        expect(mockDeleteTempImageAttachment).not.toHaveBeenCalled();
      });

      it("deletes held files when the session is reset or the panel unmounts", async () => {
        const first = await queueOneImage();
        first.rerender({ sessionId: "s1", promptHistoryEntries: [], session: undefined });
        await waitFor(() =>
          expect(mockDeleteTempImageAttachment).toHaveBeenCalledWith("/tmp/a.png"),
        );
        first.unmount();
        expect(mockDeleteTempImageAttachment).toHaveBeenCalledTimes(1);

        mockDeleteTempImageAttachment.mockClear();
        mockSendInput.mockClear();
        const second = await queueOneImage();
        second.unmount();
        expect(mockDeleteTempImageAttachment).toHaveBeenCalledWith("/tmp/a.png");
        expect(mockDeleteTempImageAttachment).toHaveBeenCalledTimes(1);
      });
    });

    it("rejects the claim and surfaces a diagnostic when the queue send fails", async () => {
      const dispatch = vi.fn();
      mockSendInput.mockRejectedValueOnce(new Error("transport down"));
      const { result } = renderController({ initialInput: "hello", isRunning: true, dispatch });
      act(() => result.current.handleSend());
      await waitFor(() =>
        expect(
          dispatch.mock.calls.some(([action]) =>
            (action as { type: string }).type.endsWith("queuedInputRejected"),
          ),
        ).toBe(true),
      );
      expect(dispatch).toHaveBeenCalledWith(
        expect.objectContaining({ type: sessionDiagnostic.type }),
      );
    });
  });
});
