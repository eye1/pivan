import { afterEach, describe, expect, it, vi } from "vitest";
import { presentDemoWindow } from "../demo/install";

function hiddenWindow(): Window {
  const win = document.implementation.createHTMLDocument("demo").defaultView ?? ({} as Window);
  const doc = document.implementation.createHTMLDocument("demo");
  Object.defineProperty(doc, "visibilityState", { configurable: true, get: () => "hidden" });
  Object.defineProperty(doc, "hidden", { configurable: true, get: () => true });
  return Object.assign(win, {
    document: doc,
    performance: { now: () => 42 },
    requestAnimationFrame: () => {
      throw new Error("real frame requested");
    },
    cancelAnimationFrame: () => {},
  }) as Window;
}

afterEach(() => vi.useRealTimers());

describe("demo window presentation", () => {
  it("reports a hidden document as visible so visibility-gated refreshes keep running", () => {
    const win = hiddenWindow();
    expect([win.document.visibilityState, win.document.hidden]).toEqual(["hidden", true]);
    presentDemoWindow(win);
    expect([win.document.visibilityState, win.document.hidden]).toEqual(["visible", false]);
  });

  it("delivers animation frames on a timer, cancellable, instead of waiting for a display frame", () => {
    vi.useFakeTimers();
    const win = hiddenWindow();
    presentDemoWindow(win);
    const seen: number[] = [];
    const first = win.requestAnimationFrame((time) => seen.push(time));
    const cancelled = win.requestAnimationFrame((time) => seen.push(-time));
    win.cancelAnimationFrame(cancelled);
    expect(first).not.toBe(cancelled);
    expect(seen).toEqual([]);
    vi.advanceTimersByTime(20);
    expect(seen).toEqual([42]);
  });
});
