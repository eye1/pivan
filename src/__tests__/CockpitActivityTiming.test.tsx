import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CockpitCallStatistics } from "../features/cockpit/ui/CockpitCallStatistics";
import type { PiSessionTiming } from "../shared/piSessionTiming";

afterEach(cleanup);
const timing: PiSessionTiming = {
  totals: { model: 60000, tool: 10000, idle: 15000 },
  phase: null,
  boundaryAt: 0,
  modelPhase: null,
  pendingIdle: null,
};

it("pauses live Cockpit timing while blurred and immediately catches up on focus", () => {
  vi.useFakeTimers();
  vi.setSystemTime(100_000);
  const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
  try {
    const { unmount } = render(
      <CockpitCallStatistics
        timing={{ ...timing, phase: "model", boundaryAt: Date.now() }}
        elapsed={{ ms: 100000, label: "1m 40s" }}
      />,
    );
    const model = () =>
      within(screen.getByLabelText("Timing breakdown")).getByText("Model work").nextElementSibling;
    const before = model()?.textContent;
    expect(before).toMatch(/\d+s/);
    focus.mockReturnValue(false);
    act(() => window.dispatchEvent(new Event("blur")));
    act(() => vi.advanceTimersByTime(20_000));
    expect(model()?.textContent).toBe(before);
    focus.mockReturnValue(true);
    act(() => window.dispatchEvent(new Event("focus")));
    expect(model()?.textContent).not.toBe(before);
    unmount();
  } finally {
    focus.mockRestore();
    vi.useRealTimers();
  }
});

it("renders one timing chart between metrics and context", () => {
  render(<CockpitCallStatistics timing={timing} elapsed={{ ms: 100000, label: "1m 40s" }} />);
  const originalRegion = screen.getByLabelText("Timing breakdown");
  const original = within(originalRegion);
  const layout = document.querySelector<HTMLElement>(".cockpit-call-statistics-layout")!;
  expect(layout.children).toHaveLength(4);
  expect(layout.children[1]).toBe(originalRegion);
  expect(layout.children[2]).toBe(screen.getByLabelText("Context composition"));
  expect(original.getByText("Model work").nextElementSibling?.textContent).toBe("1m 00s");
  expect(original.getByText("Operator wait").closest("dl")).not.toHaveTextContent("%");
  fireEvent.focus(original.getByText("Model work").parentElement!);
  expect(screen.getByRole("tooltip")).toHaveTextContent("1m 00s (60.0%)");
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("tooltip")).toBeNull();
  expect(document.querySelector("[aria-live]")).toBeNull();
});
