import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import type React from "react";
import { usePanelResize } from "../hooks/usePanelResize";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock("../parsers", () => ({
  clamp: vi.fn((value: number, min: number, max: number) => {
    if (value < min) return min;
    if (value > max) return max;
    return value;
  }),
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Simulate a mouse move + up sequence after a resize-start event */
function simulateResize(
  startEvent: Partial<React.MouseEvent<HTMLDivElement>>,
  moveDelta: number,
  moveHandler: (event: MouseEvent) => void,
) {
  const startClient = startEvent.clientX ?? startEvent.clientY ?? 0;
  moveHandler(new MouseEvent("mousemove", { clientX: startClient + moveDelta, clientY: startClient + moveDelta } as any));
  window.dispatchEvent(new MouseEvent("mouseup"));
}

// ---------------------------------------------------------------------------
// usePanelResize
// ---------------------------------------------------------------------------

describe("usePanelResize", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns startSidebarResize and startTerminalResize handlers", () => {
    const ref = { current: document.createElement("div") };
    const { result } = renderHook(() =>
      usePanelResize(ref, 320, vi.fn(), 260, vi.fn()),
    );
    expect(result.current.startSidebarResize).toBeInstanceOf(Function);
    expect(result.current.startTerminalResize).toBeInstanceOf(Function);
  });

  it("startSidebarResize sets cursor and body userSelect", () => {
    const ref = { current: document.createElement("div") };
    vi.spyOn(ref.current, "getBoundingClientRect").mockReturnValue({
      left: 0, top: 0, width: 1200, height: 800,
      right: 1200, bottom: 800, x: 0, y: 0, toJSON: () => ({}),
    });
    const setSidebarWidth = vi.fn();
    const { result } = renderHook(() =>
      usePanelResize(ref, 320, setSidebarWidth, 260, vi.fn()),
    );

    act(() => {
      result.current.startSidebarResize({
        preventDefault: vi.fn(),
        clientX: 320,
      } as unknown as React.MouseEvent<HTMLDivElement>);
    });

    expect(document.body.style.cursor).toBe("col-resize");
    expect(document.body.style.userSelect).toBe("none");

    // Cleanup
    window.dispatchEvent(new MouseEvent("mouseup"));
  });

  it("startSidebarResize calls setSidebarWidth during drag", () => {
    const ref = { current: document.createElement("div") };
    vi.spyOn(ref.current, "getBoundingClientRect").mockReturnValue({
      left: 0, top: 0, width: 1200, height: 800,
      right: 1200, bottom: 800, x: 0, y: 0, toJSON: () => ({}),
    });
    const setSidebarWidth = vi.fn();
    const { result } = renderHook(() =>
      usePanelResize(ref, 320, setSidebarWidth, 260, vi.fn()),
    );

    act(() => {
      result.current.startSidebarResize({
        preventDefault: vi.fn(),
        clientX: 320,
      } as unknown as React.MouseEvent<HTMLDivElement>);
    });

    // Simulate moving mouse right by 80px
    window.dispatchEvent(new MouseEvent("mousemove", { clientX: 400 } as any));
    expect(setSidebarWidth).toHaveBeenCalled();

    // Cleanup
    window.dispatchEvent(new MouseEvent("mouseup"));
  });

  it("startTerminalResize sets row-resize cursor", () => {
    const ref = { current: document.createElement("div") };
    vi.spyOn(ref.current, "getBoundingClientRect").mockReturnValue({
      left: 0, top: 0, width: 1200, height: 800,
      right: 1200, bottom: 800, x: 0, y: 0, toJSON: () => ({}),
    });
    const { result } = renderHook(() =>
      usePanelResize(ref, 320, vi.fn(), 260, vi.fn()),
    );

    act(() => {
      result.current.startTerminalResize({
        preventDefault: vi.fn(),
        clientY: 540,
      } as unknown as React.MouseEvent<HTMLDivElement>);
    });

    expect(document.body.style.cursor).toBe("row-resize");

    // Cleanup
    window.dispatchEvent(new MouseEvent("mouseup"));
  });

  it("restores cursor and userSelect on mouseup", () => {
    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;

    const ref = { current: document.createElement("div") };
    vi.spyOn(ref.current, "getBoundingClientRect").mockReturnValue({
      left: 0, top: 0, width: 1200, height: 800,
      right: 1200, bottom: 800, x: 0, y: 0, toJSON: () => ({}),
    });
    const { result } = renderHook(() =>
      usePanelResize(ref, 320, vi.fn(), 260, vi.fn()),
    );

    act(() => {
      result.current.startSidebarResize({
        preventDefault: vi.fn(),
        clientX: 320,
      } as unknown as React.MouseEvent<HTMLDivElement>);
    });

    expect(document.body.style.cursor).toBe("col-resize");

    window.dispatchEvent(new MouseEvent("mouseup"));

    expect(document.body.style.cursor).toBe(prevCursor);
  });
});
