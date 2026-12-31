import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CockpitCallStatistics } from "../features/cockpit/ui/CockpitCallStatistics";
import { CockpitSessionTiming } from "../features/cockpit/ui/CockpitSessionTiming";
import { CockpitTimingBreakdown } from "../features/cockpit/ui/CockpitTimingBreakdown";
import { piRpcSlice, sessionConnecting } from "../features/session-interaction/state/piRpcSlice";
import { renderWithProviders } from "./test-utils";

afterEach(cleanup);
const totals = { model: 60000, tool: 10000, idle: 15000 };

it("pauses live Cockpit timing while blurred and immediately catches up on focus", () => {
  vi.useFakeTimers();
  vi.setSystemTime(100_000);
  const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
  try {
    const sessionId = "a";
    const initial = piRpcSlice.reducer(undefined, sessionConnecting(sessionId));
    const sessions = {
      [sessionId]: {
        ...initial.sessions[sessionId],
        sessionTiming: {
          totals,
          phase: "model" as const,
          boundaryAt: Date.now(),
          modelPhase: "model" as const,
          pendingIdle: null,
        },
      },
    };
    const { unmount } = renderWithProviders(<CockpitSessionTiming sessionId={sessionId} />, {
      preloadedState: { piRpc: { sessions } },
    });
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
  const chart = (
    <CockpitTimingBreakdown
      totals={totals}
      elapsed={{ ms: 100000, label: "1m 40s" }}
      legendPercentages={false}
    />
  );
  render(<CockpitCallStatistics timingView={chart} />);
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
