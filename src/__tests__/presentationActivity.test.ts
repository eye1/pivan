import { afterEach, expect, it, vi } from "vitest";
import { scheduleStreamFlush } from "../features/session-events/events/streamFlush";
import {
  bindPresentationActivityToRoot,
  isPresentationActive,
} from "../shared/rendering/presentationActivity";
import { readAppCssWithImports } from "./test-utils";

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("exposes a single visible-and-focused CSS gate and clears it on teardown", () => {
  const focus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const root = document.documentElement;
  const unbind = bindPresentationActivityToRoot();
  const expectActive = (active: boolean) => {
    expect(isPresentationActive()).toBe(active);
    expect(root.hasAttribute("data-presentation-active")).toBe(active);
  };
  try {
    expectActive(false);
    focus.mockReturnValue(true);
    window.dispatchEvent(new Event("focus"));
    expectActive(true);
    hidden.mockReturnValue(true);
    document.dispatchEvent(new Event("visibilitychange"));
    expectActive(false);
    focus.mockReturnValue(false);
    window.dispatchEvent(new Event("blur"));
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event("visibilitychange"));
    expectActive(false);
    focus.mockReturnValue(true);
    window.dispatchEvent(new Event("focus"));
    expectActive(true);
  } finally {
    unbind();
  }
  window.dispatchEvent(new Event("focus"));
  expect(root).not.toHaveAttribute("data-presentation-active");
});

it("moves a pending frame off RAF on blur and resumes pending work on refocus once", () => {
  vi.useFakeTimers();
  const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
  const request = vi.spyOn(window, "requestAnimationFrame");
  const cancel = vi.spyOn(window, "cancelAnimationFrame");
  const flush = vi.fn();
  const cancelFirst = scheduleStreamFlush(flush);
  expect(request).toHaveBeenCalledOnce();
  focus.mockReturnValue(false);
  window.dispatchEvent(new Event("blur"));
  expect(cancel).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(249);
  expect(flush).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(1);
  expect(flush).toHaveBeenCalledOnce();
  cancelFirst();

  const cancelSecond = scheduleStreamFlush(flush);
  expect(request).toHaveBeenCalledOnce();
  focus.mockReturnValue(true);
  window.dispatchEvent(new Event("focus"));
  expect(request).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(32);
  expect(flush).toHaveBeenCalledTimes(2);
  cancelSecond();

  const cancelThird = scheduleStreamFlush(flush);
  focus.mockReturnValue(false);
  window.dispatchEvent(new Event("blur"));
  cancelThird();
  vi.runAllTimers();
  expect(flush).toHaveBeenCalledTimes(2);
});

it("pauses attached busy animations on inactivity and omits them for reduced motion", () => {
  const css = readAppCssWithImports();
  const gatedBlocks = [
    ...css.matchAll(
      /@media \(prefers-reduced-motion: no-preference\)\s*\{(?:[^{}]*\{[^{}]*\}\s*)+\}/g,
    ),
  ].map(([block]) => block);
  const busyAnimations = [
    [".pi-session-tab-status-busy .pi-session-tab-status-dot", "status-pulse"],
    [".pi-status-dot.connecting", "agent-dot-pulse"],
    [".pi-status-dot.running", "agent-dot-pulse"],
    ['.task-cockpit-comparison-activity[aria-busy="true"] svg', "task-git-activity"],
    [".worktree-removal-spinner", "worktree-removal-spin"],
    [".button-spinner", "button-spinner-spin"],
  ];
  const ungated = gatedBlocks.reduce((remaining, block) => remaining.replace(block, ""), css);
  const activeRule = /:root\[data-presentation-active\]\s*\{([^{}]*)\}/.exec(css);
  expect(activeRule?.[1].trim()).toBe("--busy-animation-play-state: running;");
  const rules = gatedBlocks.flatMap((block) => [...block.matchAll(/([^{}]+)\{([^{}]*)\}/g)]);
  for (const [selector, animation] of busyAnimations) {
    const rule = rules.find(
      ([, selectors, declarations]) =>
        selectors.split(",").some((part) => part.trim() === selector) &&
        declarations.includes(`animation: ${animation} `),
    );
    expect(rule?.[2]).toContain("animation-play-state: var(--busy-animation-play-state, paused);");
    expect(ungated).not.toContain(`animation: ${animation} `);
  }
});
