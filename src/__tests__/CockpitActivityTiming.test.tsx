import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CockpitCallStatistics } from "../features/cockpit/ui/CockpitCallStatistics";
import type { PiSessionTiming } from "../shared/piSessionTiming";

afterEach(cleanup);
const timing: PiSessionTiming = {
  totals: {
    wait: 20000,
    stream: 40000,
    tool: 10000,
    idle: 15000,
    split: { thinking: 10000, text: 15000, arguments: 5000 },
  },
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
        timing={{ ...timing, phase: "wait", boundaryAt: Date.now() }}
        elapsed={{ ms: 100000, label: "1m 40s" }}
      />,
    );
    const wait = () =>
      within(screen.getByLabelText("Timing breakdown")).getByText("Model wait").nextElementSibling;
    const before = wait()?.textContent;
    expect(before).toMatch(/\d+s/);
    focus.mockReturnValue(false);
    act(() => window.dispatchEvent(new Event("blur")));
    act(() => vi.advanceTimersByTime(20_000));
    expect(wait()?.textContent).toBe(before);
    focus.mockReturnValue(true);
    act(() => window.dispatchEvent(new Event("focus")));
    expect(wait()?.textContent).not.toBe(before);
    unmount();
  } finally {
    focus.mockRestore();
    vi.useRealTimers();
  }
});

it("renders one corrected timing chart between metrics and context", () => {
  render(<CockpitCallStatistics timing={timing} elapsed={{ ms: 100000, label: "1m 40s" }} />);
  const originalRegion = screen.getByLabelText("Timing breakdown");
  const original = within(originalRegion);
  const layout = document.querySelector<HTMLElement>(".cockpit-call-statistics-layout")!;
  expect(layout.children).toHaveLength(3);
  expect(layout.children[1]).toBe(originalRegion);
  expect(layout.children[2]).toBe(screen.getByLabelText("Context composition"));
  expect(screen.queryByLabelText("Activity timing")).toBeNull();
  expect(screen.queryByLabelText("Activity timing breakdown")).toBeNull();
  expect(layout.querySelector(".cockpit-timing-heading, .cockpit-timing-coverage")).toBeNull();
  expect(within(layout).queryByText("Session timing")).toBeNull();
  expect(within(layout).queryByText("Activity timing")).toBeNull();
  expect(layout.querySelector<HTMLElement>(".cockpit-timing-chart")).toHaveAccessibleDescription(
    /Partial coverage: unsplit output/,
  );
  expect(original.getByText("Model wait").nextElementSibling?.textContent).toBe("30s");
  expect(original.getByText("Model stream").nextElementSibling?.textContent).toBe("30s");
  expect(original.getByText("Operator wait").closest("dl")).not.toHaveTextContent("%");
  fireEvent.focus(original.getByText("Model wait").parentElement!);
  expect(screen.getByRole("tooltip")).toHaveTextContent("Model wait · 30s (30.0%)");
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("tooltip")).toBeNull();
  expect(document.querySelector("[aria-live]")).toBeNull();
});
