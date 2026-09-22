import { act, fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ActivityEntry } from "../features/session-interaction/ui/PiActivityEntry";
import {
  PiCodePreview,
  PiStaticDiffViewer,
} from "../features/session-interaction/ui/PiStaticDiffViewer";
import { renderWithProviders } from "./test-utils";

let frames: Map<number, FrameRequestCallback>;
let nextFrame: number;
let resize: () => void;
let disconnect: ReturnType<typeof vi.fn>;

function frame() {
  act(() => {
    const pending = [...frames.values()];
    frames.clear();
    pending.forEach((callback) => callback(0));
  });
}

function metrics(el: HTMLElement, height: number, viewport = 360) {
  Object.defineProperty(el, "scrollHeight", { value: height, configurable: true });
  Object.defineProperty(el, "clientHeight", { value: viewport, configurable: true });
}

function entry(
  name: "edit" | "write",
  lines: number,
  id = "call-1",
  enabled = true,
  running = true,
) {
  const content = Array.from({ length: lines }, (_, i) => `line ${i}`).join("\n");
  return (
    <ActivityEntry
      entry={{
        type: "tool-call-streaming",
        id,
        name,
        ts: 1,
        partialArgs: JSON.stringify(
          name === "write"
            ? { path: "test.ts", content }
            : { path: "test.ts", oldText: "old", newText: content },
        ),
      }}
      isStreaming={false}
      isRunning={running}
      autoFollowToolContent={enabled}
    />
  );
}

beforeEach(() => {
  frames = new Map();
  nextFrame = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.set(++nextFrame, callback);
    return nextFrame;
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

for (const tool of ["edit", "write"] as const) {
  describe(`${tool} inner preview`, () => {
    const selector = tool === "write" ? ".pi-code-preview" : ".pi-static-diff";

    it("follows first overflow and continued growth without moving horizontal or ancestor scroll", () => {
      const { container, rerender } = renderWithProviders(entry(tool, 1));
      const preview = container.querySelector<HTMLElement>(selector)!;
      metrics(preview, 100, 100);
      frame();
      expect(preview.scrollTop).toBe(0);
      container.scrollTop = 40;
      preview.scrollLeft = 12;
      metrics(preview, 700);
      rerender(entry(tool, 40));
      frame();
      expect(preview.scrollTop).toBe(340);
      metrics(preview, 900);
      rerender(entry(tool, 60));
      frame();
      expect(preview.scrollTop).toBe(540);
      expect(preview.scrollLeft).toBe(12);
      expect(container.scrollTop).toBe(40);
    });

    it("does not mistake a layout-clamped bottom for manual scrollback", () => {
      const { container, rerender } = renderWithProviders(entry(tool, 40));
      const preview = container.querySelector<HTMLElement>(selector)!;
      metrics(preview, 800);
      frame();
      frame();
      // Browser clamps scrollTop after content reflow/viewport resize.
      metrics(preview, 700);
      preview.scrollTop = 340;
      fireEvent.scroll(preview);
      metrics(preview, 1000);
      rerender(entry(tool, 65));
      frame();
      expect(preview.scrollTop).toBe(640);
    });

    it("honors scrollback immediately after follow, during queued growth, and resumes at bottom", () => {
      const { container, rerender } = renderWithProviders(entry(tool, 40));
      const preview = container.querySelector<HTMLElement>(selector)!;
      metrics(preview, 800);
      frame();
      // A real upward gesture can arrive before another animation frame.
      preview.scrollTop = 120;
      fireEvent.scroll(preview);
      metrics(preview, 900);
      rerender(entry(tool, 50));
      frame();
      frame();
      expect(preview.scrollTop).toBe(120);
      metrics(preview, 1000);
      rerender(entry(tool, 60));
      frame();
      expect(preview.scrollTop).toBe(120);
      preview.scrollTop = 640;
      fireEvent.scroll(preview);
      metrics(preview, 1100);
      rerender(entry(tool, 70));
      preview.scrollTop = 200;
      fireEvent.scroll(preview);
      frame();
      expect(preview.scrollTop).toBe(200);
      preview.scrollTop = 740;
      fireEvent.scroll(preview);
      metrics(preview, 1200);
      rerender(entry(tool, 80));
      frame();
      expect(preview.scrollTop).toBe(840);
    });

    it("does not jump on unchanged rerenders or resume a paused shrinking preview", () => {
      const { container, rerender } = renderWithProviders(entry(tool, 60));
      const preview = container.querySelector<HTMLElement>(selector)!;
      metrics(preview, 1000);
      frame();
      rerender(entry(tool, 60));
      expect(frames.size).toBe(0);
      preview.scrollTop = 100;
      fireEvent.scroll(preview);
      metrics(preview, 900);
      rerender(entry(tool, 50));
      frame();
      expect(preview.scrollTop).toBe(100);
    });

    it("notices an upward gesture before the queued scroll event arrives", () => {
      const { container, rerender } = renderWithProviders(entry(tool, 40));
      const preview = container.querySelector<HTMLElement>(selector)!;
      metrics(preview, 800);
      frame();
      metrics(preview, 900);
      rerender(entry(tool, 50));
      preview.scrollTop = 120;
      frame();
      expect(preview.scrollTop).toBe(120);
    });

    it("coalesces layout resize and cancels queued work on completion/unmount", () => {
      const { container, rerender, unmount } = renderWithProviders(entry(tool, 40));
      const preview = container.querySelector<HTMLElement>(selector)!;
      metrics(preview, 800);
      frame();
      frame();
      metrics(preview, 900);
      act(() => {
        resize();
        resize();
      });
      expect(frames.size).toBe(1);
      frame();
      expect(preview.scrollTop).toBe(540);
      metrics(preview, 1000);
      rerender(entry(tool, 60));
      rerender(entry(tool, 60, "call-1", true, false));
      frame();
      expect(preview.scrollTop).toBe(540);
      rerender(entry(tool, 70));
      unmount();
      expect(frames.size).toBe(0);
      expect(disconnect).toHaveBeenCalled();
    });

    it("isolates tool identities and leaves AI Trace eligibility off", () => {
      const { container, rerender } = renderWithProviders(entry(tool, 40));
      const first = container.querySelector<HTMLElement>(selector)!;
      metrics(first, 800);
      frame();
      frame();
      first.scrollTop = 100;
      fireEvent.scroll(first);
      rerender(entry(tool, 50, "call-2"));
      const second = container.querySelector<HTMLElement>(selector)!;
      metrics(second, 900);
      frame();
      frame();
      expect(second.scrollTop).toBe(540);
      rerender(entry(tool, 60, "call-2", false));
      metrics(second, 1000);
      act(() => resize());
      frame();
      expect(second.scrollTop).toBe(540);
    });
  });
}

it("follows same-length replacement layout after an initially empty edit", () => {
  const { container, rerender } = renderWithProviders(
    <PiStaticDiffViewer filePath="test.ts" input={{}} autoFollow />,
  );
  expect(container.querySelector(".pi-static-diff")).not.toBeNull();
  rerender(<PiStaticDiffViewer filePath="test.ts" input={{ newText: "a\nb" }} autoFollow />);
  const diff = container.querySelector<HTMLElement>(".pi-static-diff")!;
  metrics(diff, 700);
  frame();
  expect(diff.scrollTop).toBe(340);
  metrics(diff, 900);
  rerender(<PiStaticDiffViewer filePath="test.ts" input={{ newText: "c\nd" }} autoFollow />);
  frame();
  expect(diff.scrollTop).toBe(540);
});

it("keeps shared/history renderers default-off and preserves preview limits", () => {
  const { container } = renderWithProviders(
    <>
      <PiCodePreview content={"x".repeat(9000)} maxChars={8000} />
      <PiStaticDiffViewer
        filePath="test.ts"
        input={{ oldText: "old", newText: "new\n".repeat(200) }}
      />
    </>,
  );
  const code = container.querySelector<HTMLElement>(".pi-code-preview")!;
  const diff = container.querySelector<HTMLElement>(".pi-static-diff")!;
  metrics(code, 1000);
  metrics(diff, 2000);
  frame();
  expect(code.scrollTop).toBe(0);
  expect(diff.scrollTop).toBe(0);
  expect(code.querySelector("pre")?.textContent).toHaveLength(8000);
  expect(code.textContent).toContain("Preview truncated at 8,000 characters.");
  expect(diff.querySelectorAll("tbody tr").length).toBeLessThanOrEqual(160);
});
