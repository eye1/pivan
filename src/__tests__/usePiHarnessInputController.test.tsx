import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useRef, useState, type KeyboardEvent } from "react";
import { usePiHarnessInputController } from "../hooks/usePiHarnessInputController";

const mockSendInput = vi.fn();
const mockSendAbort = vi.fn();
const mockSendRaw = vi.fn();

vi.mock("../services/piRpc", () => ({
  piRpcGetAvailableThinkingLevels: vi.fn(async () => ({
    levels: ["off", "low", "medium", "high", "xhigh"],
  })),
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

describe("usePiHarnessInputController", () => {
  beforeEach(() => {
    mockSendInput.mockReset();
    mockSendAbort.mockReset();
    mockSendRaw.mockReset();
  });

  it("navigates multiple sent prompts with ArrowUp and ArrowDown", () => {
    const autocomplete = {
      handleAutocompleteKeyDown: vi.fn(() => false),
    };
    const dispatch = vi.fn();
    const textarea = document.createElement("textarea");

    const { result } = renderHook(() => {
      const [inputText, setInputText] = useState("");
      const inputRef = useRef<HTMLTextAreaElement | null>(textarea);
      const pendingCockpitPromptRef = useRef<string | null>(null);
      const controller = usePiHarnessInputController({
        sessionId: "s1",
        inputText,
        setInputText,
        inputRef,
        pendingCockpitPromptRef,
        isRunning: false,
        isCompacting: false,
        setIsCompacting: vi.fn(),
        setCompactionLabel: vi.fn(),
        dispatch,
        autocomplete,
        onRequestSettings: vi.fn(),
      });
      return { inputText, setInputText, ...controller };
    });

    for (const prompt of ["first prompt", "second prompt", "third prompt"]) {
      act(() => {
        result.current.setInputText(prompt);
      });
      act(() => {
        result.current.handleSend();
      });
    }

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

  it("restores an unsent draft when ArrowDown exits prompt history", () => {
    const autocomplete = {
      handleAutocompleteKeyDown: vi.fn(() => false),
    };
    const dispatch = vi.fn();
    const textarea = document.createElement("textarea");

    const { result } = renderHook(() => {
      const [inputText, setInputText] = useState("");
      const inputRef = useRef<HTMLTextAreaElement | null>(textarea);
      const pendingCockpitPromptRef = useRef<string | null>(null);
      const controller = usePiHarnessInputController({
        sessionId: "s1",
        inputText,
        setInputText,
        inputRef,
        pendingCockpitPromptRef,
        isRunning: false,
        isCompacting: false,
        setIsCompacting: vi.fn(),
        setCompactionLabel: vi.fn(),
        dispatch,
        autocomplete,
        onRequestSettings: vi.fn(),
      });
      return { inputText, setInputText, ...controller };
    });

    act(() => {
      result.current.setInputText("already sent");
    });
    act(() => {
      result.current.handleSend();
    });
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
    const autocomplete = {
      handleAutocompleteKeyDown: vi.fn(() => false),
    };
    const dispatch = vi.fn();
    const textarea = document.createElement("textarea");

    const { result } = renderHook(() => {
      const [inputText, setInputText] = useState("");
      const inputRef = useRef<HTMLTextAreaElement | null>(textarea);
      const pendingCockpitPromptRef = useRef<string | null>(null);
      const controller = usePiHarnessInputController({
        sessionId: "s1",
        inputText,
        setInputText,
        inputRef,
        pendingCockpitPromptRef,
        isRunning: false,
        isCompacting: false,
        setIsCompacting: vi.fn(),
        setCompactionLabel: vi.fn(),
        dispatch,
        autocomplete,
        onRequestSettings: vi.fn(),
      });
      return { inputText, setInputText, ...controller };
    });

    act(() => {
      result.current.setInputText("already sent");
    });
    act(() => {
      result.current.handleSend();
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

  it("sends edited recalled text and stores it as the newest history entry", () => {
    const autocomplete = {
      handleAutocompleteKeyDown: vi.fn(() => false),
    };
    const dispatch = vi.fn();
    const textarea = document.createElement("textarea");

    const { result } = renderHook(() => {
      const [inputText, setInputText] = useState("");
      const inputRef = useRef<HTMLTextAreaElement | null>(textarea);
      const pendingCockpitPromptRef = useRef<string | null>(null);
      const controller = usePiHarnessInputController({
        sessionId: "s1",
        inputText,
        setInputText,
        inputRef,
        pendingCockpitPromptRef,
        isRunning: false,
        isCompacting: false,
        setIsCompacting: vi.fn(),
        setCompactionLabel: vi.fn(),
        dispatch,
        autocomplete,
        onRequestSettings: vi.fn(),
      });
      return { inputText, setInputText, ...controller };
    });

    act(() => {
      result.current.setInputText("original prompt");
    });
    act(() => {
      result.current.handleSend();
    });
    act(() => {
      result.current.handleKeyDown(makeKeyboardEvent("ArrowUp"));
    });
    act(() => {
      result.current.setInputText("edited prompt");
    });
    act(() => {
      result.current.handleSend();
    });
    act(() => {
      result.current.handleKeyDown(makeKeyboardEvent("ArrowUp"));
    });

    expect(mockSendInput).toHaveBeenNthCalledWith(1, "s1", "original prompt");
    expect(mockSendInput).toHaveBeenNthCalledWith(2, "s1", "edited prompt");
    expect(result.current.inputText).toBe("edited prompt");
  });

  it("keeps prompt history isolated when the session id changes", () => {
    const autocomplete = {
      handleAutocompleteKeyDown: vi.fn(() => false),
    };
    const dispatch = vi.fn();
    const textarea = document.createElement("textarea");

    const { result, rerender } = renderHook(
      ({ sessionId }) => {
        const [inputText, setInputText] = useState("");
        const inputRef = useRef<HTMLTextAreaElement | null>(textarea);
        const pendingCockpitPromptRef = useRef<string | null>(null);
        const controller = usePiHarnessInputController({
          sessionId,
          inputText,
          setInputText,
          inputRef,
          pendingCockpitPromptRef,
          isRunning: false,
          isCompacting: false,
          setIsCompacting: vi.fn(),
          setCompactionLabel: vi.fn(),
          dispatch,
          autocomplete,
          onRequestSettings: vi.fn(),
        });
        return { inputText, setInputText, ...controller };
      },
      { initialProps: { sessionId: "s1" } },
    );

    act(() => {
      result.current.setInputText("session one prompt");
    });
    act(() => {
      result.current.handleSend();
    });

    rerender({ sessionId: "s2" });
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
    const dispatch = vi.fn();
    const textarea = document.createElement("textarea");

    const { result } = renderHook(() => {
      const [inputText, setInputText] = useState("/m");
      const inputRef = useRef<HTMLTextAreaElement | null>(textarea);
      const pendingCockpitPromptRef = useRef<string | null>(null);
      const controller = usePiHarnessInputController({
        sessionId: "s1",
        inputText,
        setInputText,
        inputRef,
        pendingCockpitPromptRef,
        isRunning: false,
        isCompacting: false,
        setIsCompacting: vi.fn(),
        setCompactionLabel: vi.fn(),
        dispatch,
        autocomplete,
        onRequestSettings: vi.fn(),
      });
      return { inputText, ...controller };
    });

    const event = makeKeyboardEvent("ArrowUp");
    act(() => {
      result.current.handleKeyDown(event);
    });

    expect(autocomplete.handleAutocompleteKeyDown).toHaveBeenCalled();
    expect(result.current.inputText).toBe("/m");
  });

  it("recalls the last sent message on empty-entry ArrowUp before stale autocomplete can consume it", () => {
    const autocomplete = {
      handleAutocompleteKeyDown: vi.fn(() => true),
    };
    const dispatch = vi.fn();
    const textarea = document.createElement("textarea");

    const { result } = renderHook(() => {
      const [inputText, setInputText] = useState("repeat this message");
      const inputRef = useRef<HTMLTextAreaElement | null>(textarea);
      const pendingCockpitPromptRef = useRef<string | null>(null);
      const controller = usePiHarnessInputController({
        sessionId: "s1",
        inputText,
        setInputText,
        inputRef,
        pendingCockpitPromptRef,
        isRunning: false,
        isCompacting: false,
        setIsCompacting: vi.fn(),
        setCompactionLabel: vi.fn(),
        dispatch,
        autocomplete,
        onRequestSettings: vi.fn(),
      });
      return { inputText, ...controller };
    });

    act(() => {
      result.current.handleSend();
    });
    expect(result.current.inputText).toBe("");

    const event = makeKeyboardEvent("ArrowUp");
    act(() => {
      result.current.handleKeyDown(event);
    });

    expect(event.preventDefault).toHaveBeenCalled();
    expect(autocomplete.handleAutocompleteKeyDown).not.toHaveBeenCalled();
    expect(result.current.inputText).toBe("repeat this message");
  });
});
