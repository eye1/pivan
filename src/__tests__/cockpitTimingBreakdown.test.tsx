import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { timingBreakdown } from "../features/cockpit/domain/timingBreakdown";
import { CockpitTimingBreakdown } from "../features/cockpit/ui/CockpitTimingBreakdown";
import { CockpitCallStatistics } from "../features/cockpit/ui/CockpitCallStatistics";
import { callStatisticsFixture } from "./factories/piResponseMeasurement";

afterEach(cleanup);
const components = (wait: number, stream = 0, tool = 0, idle = 0) => ({ wait, stream, tool, idle });

describe("Cockpit timing presentation", () => {
  it("groups saved counters with metrics before timing without changing their values", () => {
    render(
      <CockpitCallStatistics
        userMessageCount={4}
        compactionCount={2}
        cost={1.25}
        usage={{ input: 100, cacheRead: 300, cacheWrite: 100 }}
      />,
    );
    expect(
      [
        ...screen
          .getByLabelText("Session call statistics")
          .querySelectorAll(".cockpit-call-statistics-metrics dt, .cockpit-timing dt"),
      ].map((dt) => dt.textContent),
    ).toEqual([
      "Cost",
      "Cache hit",
      "Calls",
      "Avg first",
      "Output",
      "Compactions",
      "Operator messages",
      "Total",
      "Model wait",
      "Model stream",
      "Tool execute",
      "Idle",
      "Unknown",
    ]);
    for (const [label, value] of [
      ["Cost", "$1.25"],
      ["Cache hit", "60.0%"],
      ["Compactions", "2"],
      ["Operator messages", "3"],
    ]) {
      expect(screen.getByText(label).nextElementSibling?.textContent).toBe(value);
    }
  });
  it.each([
    [0, 1, []],
    [2, 1, ["Compactions"]],
    [0, 4, ["Operator messages"]],
    [2, 4, ["Compactions", "Operator messages"]],
  ])("keeps conditional counters in the metrics region (%s, %s)", (compactions, users, labels) => {
    const view = render(
      <CockpitCallStatistics compactionCount={compactions} userMessageCount={users} />,
    );
    const widget = screen.getByLabelText("Session call statistics");
    const metrics = widget.querySelector(".cockpit-call-statistics-metrics")!;
    expect(Array.from(metrics.querySelectorAll("dt"), (dt) => dt.textContent)).toEqual([
      "Cost",
      "Cache hit",
      "Calls",
      "Avg first",
      "Output",
      ...labels,
    ]);
    expect(metrics.querySelectorAll(".cockpit-call-statistics-extra")).toHaveLength(
      labels.length ? 1 : 0,
    );
    expect(metrics.nextElementSibling).toBe(screen.getByLabelText("Timing breakdown"));
    for (const label of labels) {
      const row = screen.getByText(label).parentElement!;
      row.focus();
      expect(document.activeElement).toBe(row);
      expect(row.title.length).toBeLessThan(100);
      expect(screen.getByText("Measurement details").closest("details")).toHaveTextContent(
        "snapshot",
      );
    }
    view.rerender(<CockpitCallStatistics />);
    expect(widget.querySelector(".cockpit-call-statistics-extra")).toBeNull();
    expect(
      widget.querySelectorAll(".cockpit-call-statistics-metrics dt, .cockpit-timing dt"),
    ).toHaveLength(11);
    expect(widget.querySelectorAll(".cockpit-context-composition dt")).toHaveLength(10);
  });
  it("omits provenance and toggles the timing note without moving metrics", () => {
    const statistics = callStatisticsFixture();
    const props = { statistics, compactionCount: 2, userMessageCount: 4 };
    const timing = {
      totals: { idle: 0, wait: 100000, stream: 0, tool: 0 },
      phase: null,
      boundaryAt: 0,
      modelPhase: null,
      pendingIdle: null,
    };
    const view = render(
      <CockpitCallStatistics
        {...props}
        timing={timing}
        elapsed={{ ms: 100000, label: "1m 40s" }}
      />,
    );
    const metrics = document.querySelector(".cockpit-call-statistics-metrics")!;
    const originalText = metrics.textContent;
    expect(metrics.children).toHaveLength(2);
    expect(metrics.lastElementChild?.classList.contains("cockpit-call-statistics-extra")).toBe(
      true,
    );
    expect(metrics.querySelector(".cockpit-call-statistics-storage")).toBeNull();
    expect(metrics.querySelectorAll('[tabindex="0"]')).toHaveLength(7);
    const note = document.querySelector(".cockpit-timing-note")!;
    expect(note.textContent).toBe("");
    view.rerender(
      <CockpitCallStatistics {...props} timing={timing} elapsed={{ ms: 40000, label: "40s" }} />,
    );
    expect(metrics.textContent).toBe(originalText);
    expect(screen.getByLabelText("Timing breakdown").querySelector(".cockpit-timing-note")).toBe(
      note,
    );
    expect(note.textContent).toBe("Timing breakdown differs from total by 1m 00s (150.0%).");
    view.rerender(
      <CockpitCallStatistics
        {...props}
        timing={timing}
        elapsed={{ ms: 100000, label: "1m 40s" }}
      />,
    );
    expect(document.querySelector(".cockpit-timing-note")).toBe(note);
    expect(note.textContent).toBe("");
    view.rerender(
      <CockpitCallStatistics
        {...props}
        statistics={{ ...statistics, persistence: "unavailable" }}
      />,
    );
    expect(document.querySelector(".cockpit-call-statistics-storage")).toBeNull();
    expect(document.querySelectorAll(".cockpit-call-statistics-layout")).toHaveLength(1);
    expect(document.querySelector("[aria-live]")).toBeNull();
  });
  it("normalizes the supplied sample to its own sum and preserves reported Total without a note", () => {
    const totals = components(773000, 314000, 290000);
    const result = timingBreakdown(totals, 1365000);
    expect(result.shares).toEqual([773000 / 1377000, 314000 / 1377000, 290000 / 1377000, 0, 0]);
    expect(result.mismatch).toBeNull();
    render(<CockpitTimingBreakdown totals={totals} elapsed={{ ms: 1365000, label: "22m 45s" }} />);
    for (const [label, value] of [
      ["Total", "22m 45s"],
      ["Model wait", "12m 53s"],
      ["Model stream", "5m 14s"],
      ["Tool execute", "4m 50s"],
      ["Idle", "0s"],
    ]) {
      expect(screen.getByText(label).nextElementSibling?.textContent).toBe(value);
    }
    expect(document.querySelectorAll(".cockpit-timing-slice")).toHaveLength(3);
    expect(document.querySelector(".cockpit-timing-note")?.textContent).toBe("");
    expect(document.querySelector("[aria-live]")).toBeNull();
    const chart = document.querySelector<HTMLElement>(".cockpit-timing-chart")!;
    chart.focus();
    expect(document.activeElement).toBe(chart);
    expect(document.getElementById(chart.getAttribute("aria-describedby")!)?.textContent).toContain(
      "not reported Total",
    );
    expect(totals).toEqual(components(773000, 314000, 290000));
  });
  it.each([
    [2939999, false], // Positive deficit is now explicitly Unknown.
    [2940000, false],
    [2940001, false],
    [3059999, false],
    [3060000, false],
    [3060001, true],
  ])("uses raw strict relative threshold with the absolute floor for sum %s", (sum, visible) => {
    const note = timingBreakdown(components(sum - 10000, 0, 0, 10000), 3000000).mismatch;
    expect(Boolean(note)).toBe(visible);
    if (visible) expect(note).toContain("(2.0%)");
  });
  it.each([-1, 1])("uses the unrounded inclusive 60s floor in direction %s", (direction) => {
    for (const [difference, visible] of [
      [59999, false],
      [60000, true],
      [60001, true],
    ] as const) {
      expect(
        Boolean(timingBreakdown(components(1000000 + direction * difference), 1000000).mismatch),
      ).toBe(direction > 0 && visible);
    }
    // Short sessions are eligible; the floor applies to difference, not session age.
    expect(timingBreakdown(components(90000), 30000).mismatch).toContain("1m 00s (200.0%)");
  });
  it.each([97999, 98000, 102000, 102001, 145000])(
    "suppresses small absolute differences even above 2%% (%s)",
    (sum) => {
      expect(timingBreakdown(components(sum), 100000).mismatch).toBeNull();
    },
  );
  it("includes positive Idle in shares and mismatch, keeping supplied Total and accessible bases", () => {
    const totals = components(773000, 314000, 290000, 78000);
    const original = { ...totals };
    expect(timingBreakdown(totals, 1365000)).toEqual({
      shares: [773000 / 1455000, 314000 / 1455000, 290000 / 1455000, 78000 / 1455000, 0],
      unknown: 0,
      mismatch: "Timing breakdown differs from total by 1m 30s (6.6%).",
    });
    render(<CockpitTimingBreakdown totals={totals} elapsed={{ ms: 1365000, label: "22m 45s" }} />);
    expect(screen.getByText("Total").nextElementSibling?.textContent).toBe("22m 45s");
    expect(screen.getByText("Total").parentElement?.title).toContain("first to last");
    const chart = document.querySelector<HTMLElement>(".cockpit-timing-chart")!;
    expect(chart.title).toBe("Relative shares of known timing plus Unknown, not reported Total.");
    expect(screen.getByText("Timing details").closest("details")).toHaveTextContent(
      "known categories plus the derived Unknown",
    );
    expect(document.getElementById(chart.getAttribute("aria-describedby")!)?.textContent).toContain(
      "known categories plus the derived Unknown",
    );
    expect(document.querySelectorAll(".cockpit-timing-slice")).toHaveLength(4);
    const idle = screen.getByText("Idle").parentElement!;
    expect(idle.closest("dl")?.className).toBe("cockpit-timing-legend");
    expect(idle.querySelector("dd")?.textContent).toBe("1m 18s");
    idle.focus();
    expect(document.activeElement).toBe(idle);
    for (const explanation of [
      "Completed",
      "matching answer",
      "initial",
      "current/final",
      "Frontend-observed",
    ]) {
      expect(screen.getByText("Timing details").closest("details")).toHaveTextContent(explanation);
    }
    expect(totals).toEqual(original);
    expect(document.querySelector("[aria-live]")).toBeNull();
  });
  it("draws a real Idle-only slice and keeps exactly one semantic Idle after moving it", () => {
    const view = render(
      <CockpitCallStatistics
        timing={{
          totals: components(0, 0, 0, 5000),
          phase: null,
          boundaryAt: 0,
          modelPhase: null,
          pendingIdle: null,
        }}
      />,
    );
    expect(screen.getAllByText("Idle")).toHaveLength(1);
    expect(document.querySelector(".cockpit-call-statistics-metrics")?.textContent).not.toContain(
      "Idle",
    );
    expect(
      document.querySelectorAll(
        ".cockpit-call-statistics-values:not(.cockpit-call-statistics-extra) > div",
      ),
    ).toHaveLength(5);
    const slice = document.querySelector(".cockpit-timing-slice")!;
    expect(slice.classList.contains("cockpit-timing-idle")).toBe(true);
    expect(slice.getAttribute("stroke-dasharray")).toBe("100 0");
    expect(document.querySelectorAll(".cockpit-timing-slice")).toHaveLength(1);
    view.rerender(<CockpitTimingBreakdown totals={components(1, 1, 1, 0.000001)} />);
    expect(document.querySelectorAll(".cockpit-timing-slice")).toHaveLength(4);
    expect(
      Number(
        document
          .querySelector(".cockpit-timing-slice.cockpit-timing-idle")!
          .getAttribute("stroke-dasharray")!
          .split(" ")[0],
      ),
    ).toBeLessThan(0.001);
  });
  it.each([-1, NaN, Infinity, Number.MAX_VALUE, undefined, null])(
    "rejects missing/invalid Idle %s rather than drawing a partial three-category ring",
    (idle) => {
      const totals = { ...components(1, 2, 3), idle } as ReturnType<typeof components>;
      expect(timingBreakdown(totals, 6)).toEqual({ shares: null, mismatch: null, unknown: null });
      render(<CockpitTimingBreakdown totals={totals} elapsed={{ ms: 6, label: "0s" }} />);
      expect(screen.getByText("Idle").nextElementSibling?.textContent).toBe("—");
      expect(screen.getByText("Model wait").nextElementSibling?.textContent).toBe("0s");
      expect(
        document.querySelector(".cockpit-timing-slice, .cockpit-timing-note:not(:empty)"),
      ).toBeNull();
    },
  );
  it("shows the absolute duration and percentage for the example note", () => {
    expect(timingBreakdown(components(1000000, 300000, 140000), 1350000).mismatch).toBe(
      "Timing breakdown differs from total by 1m 30s (6.7%).",
    );
  });
  it("adds only the true Unknown remainder without minimum-angle slices or shrinking overruns", () => {
    expect(timingBreakdown(components(0, 3, 1), 2).shares).toEqual([0, 0.75, 0.25, 0, 0]);
    expect(timingBreakdown(components(9), 10).shares).toEqual([0.9, 0, 0, 0, 0.1]);
    expect(timingBreakdown(components(0, 0, 0, 9), 10).shares).toEqual([0, 0, 0, 0.9, 0.1]);
    expect(timingBreakdown(components(1, 1, 1, 0.000001), 3).shares?.[3]).toBeCloseTo(
      0.000001 / 3.000001,
      12,
    );
  });
  it("distinguishes zero components from missing observations", () => {
    expect(timingBreakdown(components(0), 0)).toEqual({ shares: null, mismatch: null, unknown: 0 });
    expect(timingBreakdown(components(0), 1000)).toEqual({
      shares: [0, 0, 0, 0, 1],
      mismatch: null,
      unknown: 1000,
    });
    expect(timingBreakdown(components(0), 59999).mismatch).toBeNull();
    expect(timingBreakdown(components(0), 60000)).toEqual({
      shares: [0, 0, 0, 0, 1],
      mismatch: null,
      unknown: 60000,
    });
    const view = render(
      <CockpitTimingBreakdown totals={components(0)} elapsed={{ ms: 0, label: "0s" }} />,
    );
    expect(screen.getAllByText("0s")).toHaveLength(6);
    expect(document.querySelector(".cockpit-timing-slice")).toBeNull();
    view.rerender(<CockpitTimingBreakdown totals={null} elapsed={{ ms: 1000, label: "1s" }} />);
    expect(screen.getAllByText("—")).toHaveLength(4);
    expect(screen.getByText("Total").nextElementSibling?.textContent).toBe("1s");
    expect(document.querySelector(".cockpit-timing-note:not(:empty)")).toBeNull();
    expect(document.querySelectorAll(".cockpit-timing-slice")).toHaveLength(1);
    expect(
      document
        .querySelector(".cockpit-timing-unknown.cockpit-timing-slice")
        ?.getAttribute("stroke-dasharray"),
    ).toBe("100 0");
    const unknown = screen.getByText("Unknown").parentElement!;
    unknown.focus();
    expect(document.activeElement).toBe(unknown);
    expect(unknown.title).toBe("Retained Total not covered by known timing; not measured work.");
    const help = screen.getByText("Timing details").closest("details")!;
    expect(help).toHaveTextContent("offline/unobserved");
    expect(help).toHaveTextContent("not measured active work");
  });
  it.each([undefined, null, -1, NaN, Infinity, Number.MAX_VALUE])(
    "suppresses note for invalid/missing Total %s but retains valid component shares",
    (total) => {
      expect(timingBreakdown(components(1), total)).toEqual({
        shares: [1, 0, 0, 0, 0],
        mismatch: null,
        unknown: null,
      });
    },
  );
  it.each([-1, NaN, Infinity, Number.MAX_VALUE, undefined])(
    "rejects invalid component %s without invalid geometry or labels",
    (value) => {
      const totals = { ...components(0, 0, 1), wait: value } as ReturnType<typeof components>;
      expect(timingBreakdown(totals, 1)).toEqual({ shares: null, mismatch: null, unknown: null });
      render(<CockpitTimingBreakdown totals={totals} elapsed={{ ms: NaN, label: "NaN" }} />);
      expect(screen.getByText("Model wait").nextElementSibling?.textContent).toBe("—");
      expect(screen.getByText("Total").nextElementSibling?.textContent).toBe("—");
      expect(
        document.querySelector(".cockpit-timing-slice, .cockpit-timing-note:not(:empty)"),
      ).toBeNull();
      expect(screen.getByLabelText("Timing breakdown").textContent).not.toMatch(/NaN|Infinity/);
    },
  );
  it("rejects unsafe derived sums and overflowing percentages", () => {
    expect(timingBreakdown(components(Number.MAX_SAFE_INTEGER, 0, 0, 1), 1)).toEqual({
      shares: null,
      mismatch: null,
      unknown: null,
    });
    expect(timingBreakdown(components(60000), Number.MIN_VALUE).mismatch).toBeNull();
    expect(timingBreakdown(components(60000), 1e-308).mismatch).toBeNull();
  });
});
