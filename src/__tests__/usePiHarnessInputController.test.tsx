import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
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

function makeKeyboardEvent(key: string) {
  const textarea = document.createElement("textarea");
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
