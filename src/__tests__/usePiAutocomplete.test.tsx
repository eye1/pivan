import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { usePiAutocomplete } from "../features/session-interaction/hooks/usePiAutocomplete";

const COMMANDS = [
  { name: "model", description: "Choose model", source: "builtin" },
  { name: "merge", description: "Merge branch", source: "rpc" },
  { name: "magic", description: "Skill command", source: "skill" },
];

describe("usePiAutocomplete", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("shows filtered slash commands and can exclude skill commands", () => {
    const { result, rerender } = renderHook(
      ({ inputText, enabled }) => usePiAutocomplete(inputText, COMMANDS, enabled),
      {
        initialProps: { inputText: "/m", enabled: true },
      },
    );

    expect(result.current.showAutocomplete).toBe(true);
    expect(result.current.autocompleteItems.map((item) => item.name)).toEqual([
      "model",
      "merge",
      "magic",
    ]);

    rerender({ inputText: "/m", enabled: false });
    expect(result.current.autocompleteItems.map((item) => item.name)).toEqual(["model", "merge"]);
  });

  it("hides autocomplete for non-command input or when a space is present", () => {
    const { result, rerender } = renderHook(
      ({ inputText }) => usePiAutocomplete(inputText, COMMANDS, true),
      {
        initialProps: { inputText: "hello" },
      },
    );

    expect(result.current.showAutocomplete).toBe(false);

    rerender({ inputText: "/model now" });
    expect(result.current.showAutocomplete).toBe(false);
  });

  it("navigates, scrolls, and selects via keyboard", () => {
    const { result } = renderHook(() => usePiAutocomplete("/m", COMMANDS, true));
    const scrollIntoView = vi.fn();
    const container = document.createElement("div");
    const child = document.createElement("div");
    child.scrollIntoView = scrollIntoView;
    container.appendChild(child);
    result.current.acRef.current = container;

    const preventDefault = vi.fn();
    const onSelect = vi.fn();
    const setInputText = vi.fn();

    act(() => {
      const consumed = result.current.handleAutocompleteKeyDown(
        { key: "ArrowDown", preventDefault } as never,
        onSelect,
        setInputText,
      );
      expect(consumed).toBe(true);
    });

    expect(result.current.autocompleteIdx).toBe(0);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });

    act(() => {
      result.current.handleAutocompleteKeyDown(
        { key: "Enter", preventDefault } as never,
        onSelect,
        setInputText,
      );
    });

    expect(onSelect).toHaveBeenCalledWith("/model ");
    expect(result.current.showAutocomplete).toBe(false);
  });

  it("supports tab completion, escape dismissal, and non-consumed keys", () => {
    const { result } = renderHook(() => usePiAutocomplete("/m", COMMANDS, true));
    const preventDefault = vi.fn();
    const onSelect = vi.fn();
    const setInputText = vi.fn();

    act(() => {
      const consumed = result.current.handleAutocompleteKeyDown(
        { key: "Tab", preventDefault } as never,
        onSelect,
        setInputText,
      );
      expect(consumed).toBe(true);
    });
    expect(setInputText).toHaveBeenCalledWith("/model ");
    expect(result.current.showAutocomplete).toBe(false);

    const { result: result2 } = renderHook(() => usePiAutocomplete("/m", COMMANDS, true));
    act(() => {
      const consumed = result2.current.handleAutocompleteKeyDown(
        { key: "Escape", preventDefault } as never,
        onSelect,
        setInputText,
      );
      expect(consumed).toBe(true);
    });
    expect(result2.current.showAutocomplete).toBe(false);

    const { result: result3 } = renderHook(() => usePiAutocomplete("/m", COMMANDS, true));
    const consumed = result3.current.handleAutocompleteKeyDown(
      { key: "x", preventDefault } as never,
      onSelect,
      setInputText,
    );
    expect(consumed).toBe(false);
  });
});
