import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import type React from "react";
import { usePanelResize } from "../hooks/usePanelResize";

vi.mock("../parsers/index", () => ({
  clamp: vi.fn((value: number, min: number, max: number) => {
    if (value < min) return min;
    if (value > max) return max;
    return value;
  }),
}));

describe("usePanelResize", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns the startSidebarResize handler", () => {
    const ref = { current: document.createElement("div") };
    const { result } = renderHook(() => usePanelResize(ref, 320, vi.fn()));
    expect(result.current.startSidebarResize).toBeInstanceOf(Function);
  });

  it("startSidebarResize sets cursor and body userSelect", () => {
    const ref = { current: document.createElement("div") };
    vi.spyOn(ref.current, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 1200,
      height: 800,
      right: 1200,
      bottom: 800,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    const setSidebarWidth = vi.fn();
    const { result } = renderHook(() => usePanelResize(ref, 320, setSidebarWidth));

    act(() => {
      result.current.startSidebarResize({
        preventDefault: vi.fn(),
        clientX: 320,
      } as unknown as React.MouseEvent<HTMLDivElement>);
    });

    expect(document.body.style.cursor).toBe("col-resize");
    expect(document.body.style.userSelect).toBe("none");

    window.dispatchEvent(new MouseEvent("mouseup"));
  });

  it("startSidebarResize calls setSidebarWidth during drag", () => {
    const ref = { current: document.createElement("div") };
    vi.spyOn(ref.current, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 1200,
      height: 800,
      right: 1200,
      bottom: 800,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    const setSidebarWidth = vi.fn();
    const { result } = renderHook(() => usePanelResize(ref, 320, setSidebarWidth));

    act(() => {
      result.current.startSidebarResize({
        preventDefault: vi.fn(),
        clientX: 320,
      } as unknown as React.MouseEvent<HTMLDivElement>);
    });

    window.dispatchEvent(new MouseEvent("mousemove", { clientX: 400 } as any));
    expect(setSidebarWidth).toHaveBeenCalled();

    window.dispatchEvent(new MouseEvent("mouseup"));
  });

  it("restores cursor and userSelect on mouseup", () => {
    const prevCursor = document.body.style.cursor;
    const ref = { current: document.createElement("div") };
    vi.spyOn(ref.current, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 1200,
      height: 800,
      right: 1200,
      bottom: 800,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    const { result } = renderHook(() => usePanelResize(ref, 320, vi.fn()));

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
