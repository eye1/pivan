import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { SessionIndicatorSet } from "../features/session-interaction/ui/SessionIndicatorSet";
import { PiHarnessStatusBar } from "../features/session-interaction/ui/PiHarnessStatusBar";
import {
  clampContextPct,
  formatContextWindow,
  normalizeContextWindow,
  type PiSessionElapsed,
} from "../shared/piSessionStatus";

const ELAPSED: PiSessionElapsed = { ms: 9_000, label: "9s" };

const FULL_SET = {
  currentModel: "deepseek/deepseek-v4-flash",
  currentThinkingLevel: "medium",
  contextPct: 42,
  turnCount: 7,
  sessionCost: 0.12,
  elapsed: ELAPSED,
  onOpenModelPicker: vi.fn(),
  onOpenThinkingPicker: vi.fn(),
};

describe("SessionIndicatorSet", () => {
  it("renders the full indicator set with status-bar styling", () => {
    render(<SessionIndicatorSet {...FULL_SET} />);

    expect(screen.getByText("deepseek/deepseek-v4-flash").className).toContain(
      "cockpit-general-session-status-pill",
    );
    expect(screen.getByText("deepseek/deepseek-v4-flash").className).toContain("mono");
    expect(screen.getByText("Think: medium").className).toContain(
      "cockpit-general-session-status-pill",
    );
    expect(screen.queryByText("42%")).toBeNull();
    expect(
      screen.getByRole("progressbar", { name: "Context used" }).parentElement?.className,
    ).toContain("cockpit-general-session-context");
    expect(screen.getByText("⟳7").className).toContain("cockpit-general-session-status-value");
    expect(screen.getByText("$0.12").className).toContain("cockpit-general-session-status-value");
    expect(screen.getByText("Elapsed 9s").className).toContain(
      "cockpit-general-session-status-value",
    );
  });

  it("hides the elapsed indicator when elapsed is null", () => {
    render(<SessionIndicatorSet {...FULL_SET} elapsed={null} />);

    expect(screen.queryByText(/^Elapsed /)).toBeNull();
  });

  it("hides the turns indicator when turnCount is zero", () => {
    render(<SessionIndicatorSet {...FULL_SET} turnCount={0} />);

    expect(screen.queryByText(/^⟳/)).toBeNull();
  });

  it("hides the model and thinking indicators when absent", () => {
    render(<SessionIndicatorSet {...FULL_SET} currentModel={null} currentThinkingLevel={null} />);

    expect(screen.queryByText("deepseek/deepseek-v4-flash")).toBeNull();
    expect(screen.queryByText(/^Think:/)).toBeNull();
  });

  it("wires both picker buttons", () => {
    const onOpenModelPicker = vi.fn();
    const onOpenThinkingPicker = vi.fn();

    render(
      <SessionIndicatorSet
        {...FULL_SET}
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
  });

  it("renders the elapsed indicator with its explanatory tooltip", () => {
    render(<SessionIndicatorSet {...FULL_SET} />);
    expect(screen.getByText("Elapsed 9s").getAttribute("title")).toBe(
      "Complete applicable session activity span, from first to last credible activity; not measured work.",
    );
  });
});

describe("status-bar capacity", () => {
  it("distinguishes unknown from zero, without stale fill or numeric ARIA", () => {
    const { rerender } = render(
      <SessionIndicatorSet
        {...FULL_SET}

        contextPct={null}
        contextWindow={500000}
      />,
    );
    const bar = screen.getByRole("progressbar", { name: "Context used" });
    expect(bar).not.toHaveAttribute("aria-valuenow");
    expect(bar).toHaveAttribute(
      "aria-valuetext",
      expect.stringContaining("unknown after compaction"),
    );
    expect(bar.querySelector(".pi-context-fill")).toBeNull();
    expect(bar).toHaveTextContent("? · 500K");
    expect(screen.getByText("Think: medium")).toBeDefined();
    expect(screen.getByText("$0.12")).toBeDefined();
    rerender(<SessionIndicatorSet {...FULL_SET} contextPct={0} contextWindow={500000} />);
    expect(bar).toHaveAttribute("aria-valuenow", "0");
    expect(bar).toHaveTextContent("500K");
    expect(bar).not.toHaveTextContent("?");
    expect(bar.querySelector(".pi-context-fill")).toHaveStyle({ width: "0%" });
  });
  it.each([0, 13.4, 13.5, 26, 100, -10, 150, NaN, Infinity])(
    "keeps capacity independent of %s percent and exposes usage on the bar",
    (contextPct) => {
      const { container, rerender } = render(
        <SessionIndicatorSet
          {...FULL_SET}

          contextPct={contextPct}
          contextWindow={200000}
        />,
      );
      const label = screen.getByText("200K");
      expect(label.closest("[aria-hidden=true]")).toBeNull();
      const bar = screen.getByRole("progressbar", { name: "Context used" });
      const clamped = clampContextPct(contextPct);
      expect(bar).toHaveAttribute("title", `Context used: ${Math.round(clamped)}%`);
      expect(label.closest("[title]")).toBe(bar);
      expect(label).not.toHaveAttribute("title");
      expect(bar).toHaveAttribute("aria-valuemin", "0");
      expect(bar).toHaveAttribute("aria-valuemax", "100");
      expect(bar).toHaveAttribute("aria-valuenow", String(clamped));
      expect(bar).toHaveAttribute(
        "aria-valuetext",
        `${Math.round(clamped)}% used; model context capacity: 200K tokens`,
      );
      expect(bar).not.toHaveAttribute("tabindex");
      expect(container.querySelector(".pi-context-fill")).toHaveAttribute("aria-hidden", "true");
      expect(screen.queryByText(/^\d+%$/)).toBeNull();
      expect(bar.parentElement?.children).toHaveLength(1);
      expect(label).toHaveAttribute("aria-label", "Model context capacity: 200K tokens");
      expect(label.parentElement).toHaveClass("pi-context-bar");
      expect(container.querySelector(".pi-context-fill")).toHaveStyle({
        width: `${clampContextPct(contextPct)}%`,
      });
      rerender(<SessionIndicatorSet {...FULL_SET} contextWindow={1048576} />);
      expect(screen.queryByText("200K")).toBeNull();
      expect(screen.getByText("1M")).toBeDefined();
      expect(bar).toHaveAttribute("title", "Context used: 42%");
      expect(bar).toHaveAttribute("aria-valuenow", "42");
      expect(bar).toHaveAttribute("aria-valuetext", "42% used; model context capacity: 1M tokens");
      rerender(<SessionIndicatorSet {...FULL_SET} contextWindow={null} />);
      expect(container.querySelector(".pi-context-capacity")).toBeNull();
      expect(bar).toHaveAttribute("aria-valuetext", "42% used");
      expect(bar).toHaveAttribute("title", "Context used: 42%");
    },
  );
  it.each([undefined, null, 0, -1, 1.5, NaN, Infinity])(
    "hides unknown/invalid %s capacity",
    (contextWindow) => {
      const { container } = render(
        <SessionIndicatorSet {...FULL_SET} contextWindow={contextWindow} />,
      );
      expect(container.querySelector(".pi-context-capacity")).toBeNull();
      expect(screen.queryByText("42%")).toBeNull();
      const bar = screen.getByRole("progressbar", { name: "Context used" });
      expect(bar).toHaveAttribute("title", "Context used: 42%");
      expect(bar).toHaveAttribute("aria-valuetext", "42% used");
      expect(bar.closest("[aria-hidden=true]")).toBeNull();
    },
  );
});

it("retains capacity through the real Session wrapper after Indicators consolidation", () => {
  render(
    <PiHarnessStatusBar
      {...FULL_SET}
      status="idle"
      contextWindow={100000}
      elapsed={null}
      isCompacting={false}
      compactionLabel={null}
      onOpenModelPicker={vi.fn()}
      onOpenThinkingPicker={vi.fn()}
    />,
  );
  expect(screen.getByText("100K")).toBeDefined();
  expect(screen.queryByText("42%")).toBeNull();
  expect(screen.getByRole("progressbar", { name: "Context used" })).toHaveAttribute(
    "title",
    "Context used: 42%",
  );
});

describe("capacity formatting", () => {
  it.each([
    [999, "999"],
    [1000, "1K"],
    [1500, "2K"],
    [100000, "100K"],
    [128000, "128K"],
    [200000, "200K"],
    [1000000, "1M"],
    [1048576, "1M"],
    [2000000, "2M"],
  ])("formats %s as %s", (value, label) => {
    expect(formatContextWindow(value)).toBe(label);
  });
  it.each([undefined, null, "200000", {}, 0, -1, 1.5, NaN, Infinity])(
    "rejects untrusted %s",
    (value) => {
      expect(normalizeContextWindow(value)).toBeNull();
      expect(formatContextWindow(value)).toBeNull();
    },
  );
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
