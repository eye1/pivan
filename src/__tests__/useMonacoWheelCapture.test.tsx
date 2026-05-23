import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useMonacoDiffWheelCapture, useMonacoWheelCapture } from "../hooks/useMonacoWheelCapture";

function makeWheelEvent(deltaY: number) {
  const event = new Event("wheel", { bubbles: true, cancelable: true }) as WheelEvent;
  Object.defineProperty(event, "deltaY", { value: deltaY });
  event.preventDefault = vi.fn();
  event.stopPropagation = vi.fn();
  event.stopImmediatePropagation = vi.fn();
  return event;
}

describe("useMonacoWheelCapture", () => {
  it("captures wheel events only after activation and cleans up on dispose", () => {
    const { result } = renderHook(() => useMonacoWheelCapture());
    const domNode = document.createElement("div");
    const textarea = document.createElement("textarea");
    textarea.blur = vi.fn();
    domNode.appendChild(textarea);
    document.body.appendChild(domNode);

    let cleanup: (() => void) | undefined;
    const editor = {
      getDomNode: () => domNode,
      getScrollTop: vi.fn(() => 10),
      setScrollTop: vi.fn(),
      focus: vi.fn(),
      onDidDispose: vi.fn((cb: () => void) => {
        cleanup = cb;
      }),
    };

    act(() => {
      result.current(editor as never);
    });

    const idleWheel = makeWheelEvent(5);
    domNode.dispatchEvent(idleWheel);
    expect(idleWheel.stopImmediatePropagation).toHaveBeenCalled();
    expect(editor.setScrollTop).not.toHaveBeenCalled();

    domNode.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(editor.focus).toHaveBeenCalled();

    const activeWheel = makeWheelEvent(7);
    domNode.dispatchEvent(activeWheel);
    expect(activeWheel.preventDefault).toHaveBeenCalled();
    expect(activeWheel.stopPropagation).toHaveBeenCalled();
    expect(editor.setScrollTop).toHaveBeenCalledWith(17);

    domNode.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(textarea.blur).toHaveBeenCalled();

    document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    const afterReleaseWheel = makeWheelEvent(3);
    domNode.dispatchEvent(afterReleaseWheel);
    expect(afterReleaseWheel.stopImmediatePropagation).toHaveBeenCalled();

    cleanup?.();
    editor.setScrollTop.mockClear();
    const afterCleanupWheel = makeWheelEvent(9);
    domNode.dispatchEvent(afterCleanupWheel);
    expect(editor.setScrollTop).not.toHaveBeenCalled();
  });
});

describe("useMonacoDiffWheelCapture", () => {
  it("keeps original and modified editors in sync while active", () => {
    const { result } = renderHook(() => useMonacoDiffWheelCapture());
    const domNode = document.createElement("div");
    const textarea = document.createElement("textarea");
    textarea.blur = vi.fn();
    domNode.appendChild(textarea);
    document.body.appendChild(domNode);

    let cleanup: (() => void) | undefined;
    const originalEditor = { setScrollTop: vi.fn() };
    const modifiedEditor = {
      getScrollTop: vi.fn(() => 20),
      setScrollTop: vi.fn(),
      focus: vi.fn(),
    };
    const diffEditor = {
      getContainerDomNode: () => domNode,
      getOriginalEditor: () => originalEditor,
      getModifiedEditor: () => modifiedEditor,
      onDidDispose: vi.fn((cb: () => void) => {
        cleanup = cb;
      }),
    };

    act(() => {
      result.current(diffEditor as never);
    });

    domNode.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(modifiedEditor.focus).toHaveBeenCalled();

    const wheel = makeWheelEvent(4);
    domNode.dispatchEvent(wheel);
    expect(originalEditor.setScrollTop).toHaveBeenCalledWith(24);
    expect(modifiedEditor.setScrollTop).toHaveBeenCalledWith(24);

    domNode.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(textarea.blur).toHaveBeenCalled();

    cleanup?.();
  });
});
