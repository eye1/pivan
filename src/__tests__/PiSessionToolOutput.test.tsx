import { act, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PiToolOutput } from "../features/session-interaction/ui/PiToolOutput";
import { SESSION_OUTPUT_LINE_LIMIT } from "../features/session-interaction/domain/sessionOutputLimit";
import { useActivityAutoScroll } from "../features/session-interaction/hooks/useActivityAutoScroll";

let frames: Map<number, FrameRequestCallback>;
let resize: () => void;
let disconnect: ReturnType<typeof vi.fn>;
const text = (count: number) => Array.from({ length: count }, (_, i) => `line ${i + 1}`).join("\n");
const output = (count: number, id = "one") => (
  <PiToolOutput key={id} content={text(count)} sessionPreview />
);
function frame() {
  act(() => {
    const pending = [...frames.values()];
    frames.clear();
    pending.forEach((callback) => callback(0));
  });
}
function geometry(container: HTMLElement, height = SESSION_OUTPUT_LINE_LIMIT * 20) {
  const viewport = container.querySelector<HTMLElement>(".pi-session-tool-output")!;
  Object.defineProperty(viewport, "scrollHeight", { configurable: true, value: height });
  Object.defineProperty(viewport, "clientHeight", { configurable: true, value: 360 });
  container.querySelectorAll<HTMLElement>("[data-output-line]").forEach((line, i) => {
    Object.defineProperty(line, "offsetTop", { configurable: true, value: i * 20 });
  });
  return viewport;
}
beforeEach(() => {
  frames = new Map();
  let id = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.set(++id, callback);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  disconnect = vi.fn();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe() {}
      disconnect = disconnect;
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

it("renders only the retained tail; shared and specialized callers remain full", () => {
  const { container, rerender } = render(output(1005));
  expect(container.querySelector("pre")?.textContent).toBe(
    text(1005).split("\n").slice(5).join("\n"),
  );
  expect(container.textContent).toContain("5 older lines trimmed");
  expect(container.querySelectorAll("[data-output-line]")).toHaveLength(1000);
  for (const toolName of ["read", "write", "edit"]) {
    rerender(<PiToolOutput content={text(1005)} toolName={toolName} sessionPreview />);
    expect(container.querySelector(".pi-session-tool-output")).toBeNull();
    expect(container.querySelector("pre")?.textContent).toBe(text(1005));
  }
  rerender(<PiToolOutput content={text(1005)} />);
  expect(container.querySelector("pre")?.textContent).toBe(text(1005));
});

it("follows growth, pauses through eviction, resumes only on user bottom return, and isolates identity", () => {
  const { container, rerender } = render(output(SESSION_OUTPUT_LINE_LIMIT));
  const viewport = geometry(container);
  viewport.scrollLeft = 12;
  container.scrollTop = 43;
  frame();
  expect(viewport.scrollTop).toBe(SESSION_OUTPUT_LINE_LIMIT * 20 - 360);
  viewport.scrollTop = 405;
  fireEvent.scroll(viewport);
  rerender(output(SESSION_OUTPUT_LINE_LIMIT + 5));
  geometry(container);
  frame();
  expect(viewport.scrollTop).toBe(305);
  rerender(output(SESSION_OUTPUT_LINE_LIMIT + 30));
  geometry(container);
  frame();
  expect(viewport.scrollTop).toBe(0);
  rerender(output(SESSION_OUTPUT_LINE_LIMIT + 35));
  geometry(container);
  frame();
  expect(viewport.scrollTop).toBe(0);
  viewport.scrollTop = SESSION_OUTPUT_LINE_LIMIT * 20 - 360;
  fireEvent.scroll(viewport);
  rerender(output(SESSION_OUTPUT_LINE_LIMIT + 40));
  geometry(container);
  frame();
  expect(viewport.scrollTop).toBe(SESSION_OUTPUT_LINE_LIMIT * 20 - 360);
  expect(viewport.scrollLeft).toBe(12);
  expect(container.scrollTop).toBe(43);
  viewport.scrollTop = 100;
  fireEvent.scroll(viewport);
  rerender(output(SESSION_OUTPUT_LINE_LIMIT, "two"));
  const second = geometry(container);
  frame();
  expect(second.scrollTop).toBe(SESSION_OUTPUT_LINE_LIMIT * 20 - 360);
});

it("honors gestures during queued frames, coalesces resize, and disposes observers", () => {
  const { container, rerender, unmount } = render(output(50));
  const viewport = geometry(container, 1000);
  frame();
  expect(viewport.scrollTop).toBe(640);
  rerender(output(60));
  geometry(container, 1200);
  viewport.scrollTop = 100;
  frame();
  expect(viewport.scrollTop).toBe(100);
  rerender(output(60));
  expect(frames.size).toBe(0);
  act(() => {
    resize();
    resize();
  });
  expect(frames.size).toBe(1);
  frame();
  expect(viewport.scrollTop).toBe(100);
  act(() => resize());
  unmount();
  expect(frames.size).toBe(0);
  expect(disconnect).toHaveBeenCalled();
});

it("follows first overflow, same-size replacements and delayed visible geometry", () => {
  const { container, rerender } = render(output(1));
  const viewport = geometry(container, 20);
  Object.defineProperty(viewport, "clientHeight", { configurable: true, value: 0 });
  frame();
  expect(viewport.scrollTop).toBe(0);
  geometry(container, 20);
  act(() => resize());
  frame();
  rerender(output(50));
  geometry(container, 1000);
  frame();
  expect(viewport.scrollTop).toBe(640);
  rerender(<PiToolOutput key="one" content={text(50).replace(/line/g, "wide")} sessionPreview />);
  geometry(container, 1200);
  frame();
  expect(viewport.scrollTop).toBe(840);
});

it("preserves a wrapped retained anchor rather than assuming fixed-height lines", () => {
  const { container, rerender } = render(output(SESSION_OUTPUT_LINE_LIMIT));
  const viewport = geometry(container);
  frame();
  container.querySelectorAll<HTMLElement>("[data-output-line]").forEach((line, i) => {
    Object.defineProperty(line, "offsetTop", {
      configurable: true,
      value: i * 20 + Math.min(i, 20) * 20,
    });
  });
  viewport.scrollTop = 805;
  fireEvent.scroll(viewport);
  rerender(output(SESSION_OUTPUT_LINE_LIMIT + 5));
  geometry(container);
  container.querySelectorAll<HTMLElement>("[data-output-line]").forEach((line, i) => {
    Object.defineProperty(line, "offsetTop", {
      configurable: true,
      value: i * 20 + Math.min(i, 15) * 20,
    });
  });
  frame();
  expect(viewport.scrollTop).toBe(605);
});

function Transcript({ count }: { count: number }) {
  const { activityFeedRef, activityFeedContentRef, handleScroll, handleActivityWheel } =
    useActivityAutoScroll({ activityVersion: count });
  return (
    <div
      data-testid="transcript"
      ref={activityFeedRef}
      onScroll={handleScroll}
      onWheel={handleActivityWheel}
    >
      <div ref={activityFeedContentRef}>{output(count)}</div>
    </div>
  );
}

it("preserves outer user scroll-away through inner follow and tail eviction", () => {
  const { container, getByTestId, rerender } = render(
    <Transcript count={SESSION_OUTPUT_LINE_LIMIT} />,
  );
  const outer = getByTestId("transcript");
  Object.defineProperty(outer, "scrollHeight", { configurable: true, value: 3000 });
  Object.defineProperty(outer, "clientHeight", { configurable: true, value: 600 });
  const inner = geometry(container);
  frame();
  frame();
  frame();
  expect(outer.scrollTop).toBe(2400);
  fireEvent.wheel(outer, { deltaY: -120 });
  outer.scrollTop = 100;
  fireEvent.scroll(outer);
  rerender(<Transcript count={SESSION_OUTPUT_LINE_LIMIT + 5} />);
  geometry(container);
  frame();
  frame();
  expect(inner.scrollTop).toBe(SESSION_OUTPUT_LINE_LIMIT * 20 - 360);
  expect(outer.scrollTop).toBe(100);
});

it("retains meaningful final blank lines within the preview boundary", () => {
  const content = text(SESSION_OUTPUT_LINE_LIMIT) + "\n\n";
  const { container } = render(<PiToolOutput content={content} sessionPreview />);
  expect(container.querySelectorAll("[data-output-line]")).toHaveLength(SESSION_OUTPUT_LINE_LIMIT);
  expect(container.querySelector("pre")?.textContent).toBe(
    text(SESSION_OUTPUT_LINE_LIMIT).split("\n").slice(1).join("\n") + "\n\n",
  );
});

it("does not resume when a shrinking layout clamps paused scrollback to bottom", () => {
  const { container, rerender } = render(output(SESSION_OUTPUT_LINE_LIMIT));
  const viewport = geometry(container);
  frame();
  viewport.scrollTop = 800;
  fireEvent.scroll(viewport);
  rerender(output(10));
  geometry(container, 200);
  viewport.scrollTop = 0;
  fireEvent.scroll(viewport);
  frame();
  rerender(output(SESSION_OUTPUT_LINE_LIMIT));
  geometry(container);
  frame();
  expect(viewport.scrollTop).toBe(0);
});

it("initializes completed hidden bodies on opening and resets only on reopen", () => {
  const { container, rerender } = render(
    <details>{output(SESSION_OUTPUT_LINE_LIMIT + 5)}</details>,
  );
  const viewport = geometry(container);
  const details = container.querySelector("details")!;
  frame();
  expect(viewport.scrollTop).toBe(0);
  details.open = true;
  fireEvent(details, new Event("toggle"));
  frame();
  expect(viewport.scrollTop).toBe(SESSION_OUTPUT_LINE_LIMIT * 20 - 360);
  viewport.scrollTop = 405;
  fireEvent.scroll(viewport);
  rerender(<details open>{output(SESSION_OUTPUT_LINE_LIMIT + 5)}</details>);
  frame();
  expect(viewport.scrollTop).toBe(405);
  details.open = false;
  fireEvent(details, new Event("toggle"));
  rerender(<details>{output(SESSION_OUTPUT_LINE_LIMIT + 10)}</details>);
  geometry(container);
  details.open = true;
  fireEvent(details, new Event("toggle"));
  frame();
  expect(viewport.scrollTop).toBe(SESSION_OUTPUT_LINE_LIMIT * 20 - 360);
});
