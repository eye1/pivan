/**
 * Tests for the shared session indicator set (SessionIndicatorSet) and its
 * clampContextPct helper.
 *
 * Both the Pi session view bottom status bar ("status-bar" variant) and the
 * Cockpit General tab status row ("general-row" variant) render the identical
 * indicator set from this single component.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { SessionIndicatorSet } from "../features/session-interaction/ui/SessionIndicatorSet";
import { clampContextPct, type PiSessionElapsed } from "../shared/piSessionStatus";

const ELAPSED: PiSessionElapsed = { ms: 9_000, label: "9s" };

const FULL_SET = {
  currentModel: "deepseek/deepseek-v4-flash",
  currentThinkingLevel: "medium",
  contextPct: 42,
  turnCount: 7,
  sessionCost: 0.12,
  elapsed: ELAPSED,
};

describe("SessionIndicatorSet", () => {
  it("renders the full indicator set on the status-bar variant with General-like styling", () => {
    render(<SessionIndicatorSet {...FULL_SET} variant="status-bar" />);

    expect(screen.getByText("deepseek/deepseek-v4-flash").className).toContain(
      "cockpit-general-session-status-pill",
    );
    expect(screen.getByText("deepseek/deepseek-v4-flash").className).toContain("mono");
    expect(screen.getByText("Think: medium").className).toContain(
      "cockpit-general-session-status-pill",
    );
    expect(screen.getByText("42%").className).toContain("cockpit-general-session-status-value");
    expect(screen.getByText("42%").parentElement?.className).toContain(
      "cockpit-general-session-context",
    );
    expect(screen.getByText("⟳7").className).toContain("cockpit-general-session-status-value");
    expect(screen.getByText("$0.12").className).toContain("cockpit-general-session-status-value");
    expect(screen.getByText("Elapsed 9s").className).toContain(
      "cockpit-general-session-status-value",
    );
  });

  it("renders the full indicator set on the general-row variant", () => {
    render(<SessionIndicatorSet {...FULL_SET} variant="general-row" />);

    expect(screen.getByText("deepseek/deepseek-v4-flash")).toBeDefined();
    expect(screen.getByText("Think: medium")).toBeDefined();
    expect(screen.getByText("42%")).toBeDefined();
    expect(screen.getByText("⟳7")).toBeDefined();
    expect(screen.getByText("$0.12")).toBeDefined();
    expect(screen.getByText("Elapsed 9s")).toBeDefined();
  });

  it("hides the elapsed indicator when elapsed is null", () => {
    render(<SessionIndicatorSet {...FULL_SET} elapsed={null} variant="general-row" />);

    expect(screen.queryByText(/^Elapsed /)).toBeNull();
  });

  it("hides the turns indicator when turnCount is zero", () => {
    render(<SessionIndicatorSet {...FULL_SET} turnCount={0} variant="status-bar" />);

    expect(screen.queryByText(/^⟳/)).toBeNull();
  });

  it("hides the model and thinking indicators when absent", () => {
    render(
      <SessionIndicatorSet
        {...FULL_SET}
        currentModel={null}
        currentThinkingLevel={null}
        variant="general-row"
      />,
    );

    expect(screen.queryByText("deepseek/deepseek-v4-flash")).toBeNull();
    expect(screen.queryByText(/^Think:/)).toBeNull();
  });

  it("wires click handlers on the status-bar variant only", () => {
    const onOpenModelPicker = vi.fn();
    const onOpenThinkingPicker = vi.fn();

    const { rerender } = render(
      <SessionIndicatorSet
        {...FULL_SET}
        variant="status-bar"
        onOpenModelPicker={onOpenModelPicker}
        onOpenThinkingPicker={onOpenThinkingPicker}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "deepseek/deepseek-v4-flash" }));
    fireEvent.click(screen.getByRole("button", { name: "Think: medium" }));
    expect(onOpenModelPicker).toHaveBeenCalledTimes(1);
    expect(onOpenThinkingPicker).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Think: medium" })).toHaveAttribute(
      "title",
      "Change thinking for this session",
    );

    rerender(<SessionIndicatorSet {...FULL_SET} variant="general-row" />);

    // General-row indicators are plain spans: no click handlers, no buttons.
    expect(screen.queryByRole("button", { name: "deepseek/deepseek-v4-flash" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Think: medium" })).toBeNull();
    expect(screen.getByText("deepseek/deepseek-v4-flash").getAttribute("title")).toBe(
      "Current model",
    );
    expect(screen.getByText("Think: medium").getAttribute("title")).toBe("Current thinking level");
  });

  it("renders the elapsed indicator with the shared tooltip on both variants", () => {
    render(<SessionIndicatorSet {...FULL_SET} variant="status-bar" />);
    expect(screen.getByText("Elapsed 9s").getAttribute("title")).toBe(
      "Elapsed session activity time",
    );
  });
});

describe("clampContextPct", () => {
  it("clamps to [0, 100] and treats non-finite values as zero", () => {
    expect(clampContextPct(42)).toBe(42);
    expect(clampContextPct(-5)).toBe(0);
    expect(clampContextPct(150)).toBe(100);
    expect(clampContextPct(Number.NaN)).toBe(0);
    expect(clampContextPct(Number.POSITIVE_INFINITY)).toBe(0);
  });
});
