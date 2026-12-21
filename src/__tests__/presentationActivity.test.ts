import { afterEach, expect, it, vi } from "vitest";
import { scheduleStreamFlush } from "../features/session-events/events/streamFlush";
import {
  bindPresentationActivityToRoot,
  isPresentationActive,
} from "../shared/rendering/presentationActivity";
import { withStylesheet } from "./fixtures/cssFixture";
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

function animationRules(rules: CSSRuleList, motionOptIn = false) {
  const animations: Array<{ rule: CSSStyleRule; motionOptIn: boolean }> = [];
  for (const rule of rules) {
    if (rule instanceof CSSStyleRule && (rule.style.animation || rule.style.animationName)) {
      animations.push({ rule, motionOptIn });
    } else if (rule instanceof CSSGroupingRule) {
      const optsIn =
        rule instanceof CSSMediaRule &&
        rule.conditionText === "(prefers-reduced-motion: no-preference)";
      animations.push(...animationRules(rule.cssRules, motionOptIn || optsIn));
    }
  }
  return animations;
}

it("pauses attached busy animations on inactivity and omits them for reduced motion", () => {
  withStylesheet(
    readAppCssWithImports(),
    `<span class="pi-session-tab-status-busy"><span class="pi-session-tab-status-dot" data-busy></span></span>
     <span class="pi-status-dot connecting" data-busy></span>
     <span class="pi-status-dot running" data-busy></span>
     <span class="task-cockpit-comparison-activity" aria-busy="true"><svg data-busy></svg></span>
     <span class="worktree-removal-spinner" data-busy></span>
     <span class="button-spinner" data-busy></span>`,
    (fixture, sheet) => {
      const root = document.documentElement;
      const playState = "--busy-animation-play-state";
      try {
        expect(getComputedStyle(root).getPropertyValue(playState)).not.toBe("running");
        root.setAttribute("data-presentation-active", "");
        expect(getComputedStyle(root).getPropertyValue(playState)).toBe("running");
      } finally {
        root.removeAttribute("data-presentation-active");
      }
      const animations = animationRules(sheet.cssRules);
      for (const indicator of fixture.querySelectorAll("[data-busy]")) {
        const matching = animations.filter(({ rule }) => indicator.matches(rule.selectorText));
        expect(matching, indicator.outerHTML).not.toHaveLength(0);
        for (const { rule, motionOptIn } of matching) {
          expect(motionOptIn, rule.selectorText).toBe(true);
          expect(rule.style.animationPlayState).toBe(`var(${playState}, paused)`);
        }
      }
    },
  );
});
