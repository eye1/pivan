import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { timingBreakdown } from "../features/cockpit/domain/timingBreakdown";
import { CockpitTimingBreakdown } from "../features/cockpit/ui/CockpitTimingBreakdown";
import { CockpitCallStatistics } from "../features/cockpit/ui/CockpitCallStatistics";
import { callStatisticsFixture } from "./factories/piResponseMeasurement";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
const components = (wait: number, stream = 0, tool = 0, idle = 0) => ({ wait, stream, tool, idle });

describe("Cockpit timing presentation", () => {
  it.each([true, false])(
    "retains the chart description without a visible coverage band (partial=%s)",
    (partial) => {
      render(<CockpitTimingBreakdown totals={components(10000)} partial={partial} />);
      const region = screen.getByRole("region", { name: "Timing breakdown" });
      const chart = region.querySelector<HTMLElement>(".cockpit-timing-chart")!;
      expect(chart).toHaveAccessibleDescription(/known categories plus the derived Unknown/);
      if (partial) expect(chart).toHaveAccessibleDescription(/Partial coverage: unsplit output/);
      else expect(chart).not.toHaveAccessibleDescription(/Partial coverage/);
      expect(region.querySelector(".cockpit-timing-heading, .cockpit-timing-coverage")).toBeNull();
      expect(screen.queryByText("Partial coverage · some output unsplit")).toBeNull();
      expect(region.querySelector(".cockpit-timing-note")).not.toBeNull();
    },
  );
  it("keeps mounted category structure stable below 2s and cleans disclosures at threshold crossings", () => {
    const totals = components(10000, 2000);
    const view = render(
      <CockpitTimingBreakdown totals={totals} elapsed={{ ms: 12000, label: "12s" }} />,
    );
    const wait = screen.getByText("Model wait").parentElement;
    const stream = screen.getByText("Model stream").parentElement!;
    fireEvent.focus(stream);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Model stream · 2s");
    view.rerender(
      <CockpitTimingBreakdown
        totals={components(10000, 1999)}
        elapsed={{ ms: 12000, label: "12s" }}
      />,
    );
    expect(screen.queryByRole("tooltip")).toBeNull();
    const structure = document.querySelector(".cockpit-timing-legend")!.innerHTML;
    for (const ms of [12000, 12500, 13000, 13998]) {
      view.rerender(
        <CockpitTimingBreakdown
          totals={components(10000, 1999)}
          elapsed={{ ms, label: "unchanged basis" }}
        />,
      );
      expect(document.querySelector(".cockpit-timing-legend")!.innerHTML).toBe(structure);
      expect(screen.getByText("Model wait").parentElement).toBe(wait);
      expect(document.querySelectorAll(".cockpit-timing-slice")).toHaveLength(1);
    }
    view.rerender(
      <CockpitTimingBreakdown
        totals={components(10000, 1999)}
        elapsed={{ ms: 13999, label: "14s" }}
      />,
    );
    expect(screen.getByText("Unknown").nextElementSibling).toHaveTextContent("2s");
    expect(document.querySelectorAll(".cockpit-timing-slice")).toHaveLength(2);
  });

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
      "Nohup calls",
      "Compactions",
      "Operator replies",
      "Total",
      "Model wait",
      "Model stream",
      "Tool execute",
      "Operator wait",
      "Unknown",
    ]);
    for (const [label, value] of [
      ["Cost", "$1.25"],
      ["Cache hit", "60.0%"],
      ["Compactions", "2"],
      ["Operator replies", "3"],
    ]) {
      expect(screen.getByText(label).nextElementSibling?.textContent).toBe(value);
    }
  });
  it.each([
    [0, 1, []],
    [2, 1, ["Compactions"]],
    [0, 4, ["Operator replies"]],
    [2, 4, ["Compactions", "Operator replies"]],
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
      "Nohup calls",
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
      expect(screen.queryByText("Measurement details")).toBeNull();
    }
    view.rerender(<CockpitCallStatistics />);
    expect(widget.querySelector(".cockpit-call-statistics-extra")).toBeNull();
    expect(
      widget.querySelectorAll(".cockpit-call-statistics-metrics dt, .cockpit-timing dt"),
    ).toHaveLength(12);
    expect(widget.querySelectorAll(".cockpit-context-composition dt")).toHaveLength(1);
  });
  it("omits provenance and samples the timing note without moving metrics", () => {
    vi.useFakeTimers();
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
    expect(metrics.querySelectorAll('[tabindex="0"]')).toHaveLength(8);
    const note = document.querySelector(".cockpit-timing-note")!;
    expect(note.textContent).toBe("");
    view.rerender(
      <CockpitCallStatistics {...props} timing={timing} elapsed={{ ms: 40000, label: "40s" }} />,
    );
    act(() => vi.advanceTimersByTime(10000));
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
    act(() => vi.advanceTimersByTime(10000));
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
      ["Model wait", "12m 53s (56.1%)"],
      ["Model stream", "5m 14s (22.8%)"],
      ["Tool execute", "4m 50s (21.1%)"],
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
    expect(chart.title).toBe(""); // Generic native hover must not mask slice values.
    expect(screen.queryByText("Timing details")).toBeNull();
    expect(document.getElementById(chart.getAttribute("aria-describedby")!)?.textContent).toContain(
      "known categories plus the derived Unknown",
    );
    expect(document.querySelectorAll(".cockpit-timing-slice")).toHaveLength(4);
    const idle = screen.getByText("Operator wait").parentElement!;
    expect(idle.closest("dl")?.className).toBe("cockpit-timing-legend");
    expect(idle.querySelector("dd")?.textContent).toBe("1m 18s (5.4%)");
    fireEvent.focus(idle);
    expect(screen.getByRole("tooltip").textContent).toBe(
      "Operator wait · 1m 18s (5.4%). Completed connected operator waits only.",
    );
    expect(document.querySelector("details, summary, button")).toBeNull();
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
    expect(screen.getAllByText("Operator wait")).toHaveLength(1);
    expect(document.querySelector(".cockpit-call-statistics-metrics")?.textContent).not.toContain(
      "Operator wait",
    );
    expect(
      document.querySelectorAll(
        ".cockpit-call-statistics-values:not(.cockpit-call-statistics-extra) > div",
      ),
    ).toHaveLength(6);
    const slice = document.querySelector(".cockpit-timing-slice")!;
    expect(slice.classList.contains("cockpit-timing-idle")).toBe(true);
    expect(slice.tagName).toBe("circle");
    expect(document.querySelector(".cockpit-timing-boundary")).toBeNull();
    expect(document.querySelectorAll(".cockpit-timing-slice")).toHaveLength(1);
    view.rerender(
      <CockpitTimingBreakdown totals={components(100000000, 100000000, 100000000, 2000)} />,
    );
    expect(document.querySelectorAll(".cockpit-timing-slice")).toHaveLength(4);
    expect(document.querySelector(".cockpit-timing-slice.cockpit-timing-idle")?.tagName).toBe(
      "path",
    );
    expect(screen.getByText("Operator wait").nextElementSibling?.textContent).toBe("2s (<0.1%)");
    const boundaries = document.querySelectorAll(".cockpit-timing-boundary");
    expect(boundaries).toHaveLength(4);
    expect(Number(boundaries[0].getAttribute("stroke-width"))).toBeLessThan(0.001);
  });
  it.each([-1, NaN, Infinity, Number.MAX_VALUE, undefined, null])(
    "rejects missing/invalid Idle %s rather than drawing a partial three-category ring",
    (idle) => {
      const totals = { ...components(2000, 3000, 4000), idle } as ReturnType<typeof components>;
      expect(timingBreakdown(totals, 9000)).toEqual({
        shares: null,
        mismatch: null,
        unknown: null,
      });
      render(<CockpitTimingBreakdown totals={totals} elapsed={{ ms: 9000, label: "9s" }} />);
      expect(screen.getByText("Operator wait").nextElementSibling?.textContent).toBe("—");
      expect(screen.getByText("Model wait").nextElementSibling?.textContent).toBe("2s");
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
    expect(screen.getAllByText("0s")).toHaveLength(1);
    expect(document.querySelector(".cockpit-timing-legend")?.children).toHaveLength(0);
    expect(document.querySelector(".cockpit-timing-slice")).toBeNull();
    view.rerender(<CockpitTimingBreakdown totals={null} elapsed={{ ms: 2000, label: "2s" }} />);
    expect(screen.getAllByText("—")).toHaveLength(4);
    expect(screen.getByText("Total").nextElementSibling?.textContent).toBe("2s");
    expect(document.querySelector(".cockpit-timing-note:not(:empty)")).toBeNull();
    expect(document.querySelectorAll(".cockpit-timing-slice")).toHaveLength(1);
    expect(document.querySelector(".cockpit-timing-unknown.cockpit-timing-slice")?.tagName).toBe(
      "circle",
    );
    const unknown = screen.getByText("Unknown").parentElement!;
    fireEvent.focus(unknown);
    expect(screen.getByRole("tooltip").textContent).toBe(
      "Unknown · 2s (100.0%). Session activity Total not covered by known timing; not measured work.",
    );
    expect(screen.queryByText("Timing details")).toBeNull();
    expect(document.body).not.toHaveTextContent("offline/unobserved");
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
  it.each([0, 1, 499, 999, 1999, 1999.999])(
    "omits raw %sms rows and slices without reattributing known time to Unknown",
    (ms) => {
      render(
        <CockpitTimingBreakdown
          totals={components(10000, ms, ms, 0)}
          elapsed={{ ms: 10000 + ms * 3, label: "Total unchanged" }}
        />,
      );
      expect(screen.getByText("Model wait").nextElementSibling?.textContent).toBe("10s (100.0%)");
      for (const label of ["Operator wait", "Model stream", "Tool execute", "Unknown"])
        expect(screen.queryByText(label)).toBeNull();
      expect(screen.getByText("Total").nextElementSibling?.textContent).toBe("Total unchanged");
      expect(
        Array.from(document.querySelectorAll(".cockpit-timing-slice"), (el) =>
          el.getAttribute("data-timing-category"),
        ),
      ).toEqual(["wait"]);
    },
  );
  it("gives each visible arc its own hover value and a matching associated keyboard disclosure", () => {
    render(
      <CockpitTimingBreakdown
        totals={components(10000, 20000, 30000, 40000)}
        elapsed={{ ms: 125000, label: "2m 05s" }}
      />,
    );
    const slices = document.querySelectorAll(".cockpit-timing-slice");
    expect(slices).toHaveLength(5);
    expect(document.querySelectorAll(".cockpit-timing-boundary")).toHaveLength(5);
    for (const slice of slices) {
      expect(slice.tagName).toBe("path"); // Real arcs, not overlapping full-circle hit targets.
      fireEvent.mouseEnter(slice);
      const row = document.querySelector<HTMLElement>(
        `.cockpit-timing-legend [data-timing-category="${slice.getAttribute("data-timing-category")}"]`,
      )!;
      const text = screen.getByRole("tooltip").textContent;
      expect(text).toContain(
        `${row.querySelector("dt")!.textContent} · ${row.querySelector("dd")!.textContent}`,
      );
      fireEvent.keyDown(document, { key: "Escape" });
      expect(screen.queryByRole("tooltip")).toBeNull();
      fireEvent.focus(row);
      expect(screen.getByRole("tooltip").textContent).toBe(text);
      expect(screen.getByRole("tooltip").id).toBe(row.getAttribute("aria-describedby"));
      fireEvent.blur(row);
      expect(screen.queryByRole("tooltip")).toBeNull();
    }
  });
  it("updates valid disclosures in place, discards removal and cleans portal/listener/timer lifetime", () => {
    vi.useFakeTimers();
    const { rerender, unmount } = render(
      <CockpitTimingBreakdown totals={components(3000, 3000)} />,
    );
    const reveal = () =>
      fireEvent.mouseEnter(
        document.querySelector('.cockpit-timing-slice[data-timing-category="stream"]')!,
      );
    reveal();
    expect(screen.getByRole("tooltip")).toHaveTextContent("Model stream · 3s (50.0%)");
    const tooltip = screen.getByRole("tooltip");
    rerender(<CockpitTimingBreakdown totals={components(6000, 3000)} />);
    expect(screen.getByRole("tooltip")).toBe(tooltip);
    expect(tooltip).toHaveTextContent("Model stream · 3s (33.3%)");
    fireEvent.keyDown(document, { key: "Escape" });
    rerender(<CockpitTimingBreakdown totals={components(3000, 3000)} />);
    expect(screen.queryByRole("tooltip")).toBeNull(); // Dismissed data returning must not resurrect hover.
    reveal();
    rerender(<CockpitTimingBreakdown totals={components(3000, 1999)} />);
    expect(screen.queryByText("Model stream")).toBeNull();
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.focus(screen.getByText("Model wait").parentElement!);
    fireEvent.scroll(document);
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.mouseEnter(document.querySelector(".cockpit-timing-slice")!);
    fireEvent.mouseLeave(document.querySelector(".cockpit-timing-slice")!);
    act(() => vi.advanceTimersByTime(150));
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.mouseEnter(document.querySelector(".cockpit-timing-slice")!);
    fireEvent.mouseLeave(document.querySelector(".cockpit-timing-slice")!);
    unmount();
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
  });
  it("discards unavailable categories and detached anchors without resurrecting disclosure", async () => {
    const view = render(<CockpitTimingBreakdown totals={components(3000, 3000)} identity="a" />);
    fireEvent.focus(screen.getByText("Model stream").parentElement!);
    view.rerender(<CockpitTimingBreakdown totals={components(3000, NaN)} identity="a" />);
    expect(screen.queryByRole("tooltip")).toBeNull();
    view.rerender(<CockpitTimingBreakdown totals={components(3000, 3000)} identity="a" />);
    expect(screen.queryByRole("tooltip")).toBeNull();
    const anchor = document.querySelector('.cockpit-timing-slice[data-timing-category="stream"]')!;
    fireEvent.mouseEnter(anchor);
    await act(async () => {
      // Changing two arcs to a single circle replaces the same-category SVG anchor.
      view.rerender(<CockpitTimingBreakdown totals={components(0, 3000)} identity="a" />);
    });
    expect(anchor.isConnected).toBe(false);
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.focus(screen.getByText("Model stream").parentElement!);
    view.rerender(<CockpitTimingBreakdown totals={components(0, 3000)} identity="b" />);
    expect(screen.queryByRole("tooltip")).toBeNull();
    view.rerender(<CockpitTimingBreakdown totals={components(0, 3000)} identity="a" />);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("uses displayed-sum percentages for overrun/zero/missing Total and omits unsafe shares", () => {
    const view = render(
      <CockpitTimingBreakdown
        totals={components(10000, 30000)}
        elapsed={{ ms: 1000, label: "1s" }}
      />,
    );
    expect(screen.getByText("Model wait").nextElementSibling?.textContent).toBe("10s (25.0%)");
    view.rerender(
      <CockpitTimingBreakdown totals={components(10000, 30000)} elapsed={{ ms: 0, label: "0s" }} />,
    );
    expect(screen.getByText("Model stream").nextElementSibling?.textContent).toBe("30s (75.0%)");
    view.rerender(<CockpitTimingBreakdown totals={components(10000, 30000)} />);
    expect(screen.getByText("Model wait").nextElementSibling?.textContent).toBe("10s (25.0%)");
    view.rerender(<CockpitTimingBreakdown totals={components(Number.MAX_SAFE_INTEGER, 0, 0, 1)} />);
    expect(screen.queryByText("Operator wait")).toBeNull();
    expect(document.querySelector(".cockpit-timing-slice")).toBeNull();
    expect(document.querySelector(".cockpit-timing-legend")?.textContent).not.toContain("%");
  });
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
