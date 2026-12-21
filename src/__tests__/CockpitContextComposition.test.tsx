import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CockpitContextComposition } from "../features/cockpit/ui/CockpitContextComposition";
import { estimateContext, type ContextComposition } from "../shared/contextComposition";

const known = (occupied: number, content = ""): ContextComposition => ({
  state: "known",
  capacity: 100000,
  occupied,
  estimate: estimateContext([{ role: "system", content, toolsAdded: [] }]),
});
const row = (label: string) => screen.getByText(label, { selector: "dt" }).parentElement!;
const rows = () =>
  Array.from(
    document.querySelectorAll("dl > div[data-context-disclosure]"),
    (element) =>
      `${element.getAttribute("data-context-disclosure")}:${element.querySelector("dd")?.textContent}`,
  );
const geometry = () =>
  Array.from(document.querySelectorAll("rect[data-category]"), (tile) => tile.outerHTML);

const weighted = (): ContextComposition => ({
  ...known(50000),
  estimate: {
    ...estimateContext([]),
    partial: false,
    reasons: [],
    weights: {
      instructions: 10000,
      tools: 100,
      conversation: 10000,
      toolActivity: 0,
      readMaterial: 29900,
      injected: 0,
      summaries: 0,
      images: 0,
    },
  },
});

describe("accessible capacity composition", () => {
  it.each([
    ["retained updating", { ...known(0), state: "updating" }, /Updating/],
    ["retained stale", { ...known(0), state: "stale" }, /Stale/],
    ["failed refresh", { ...known(0), state: "unavailable" }, /Stale · read unavailable/],
    ["updating without data", { state: "updating" }, /Unavailable · Updating/],
    ["no sample", null, /^Unavailable$/],
    [
      "missing attribution",
      { ...known(25000), estimate: estimateContext([]) },
      /Partial attribution.*Unavailable attribution: Instructions · —; Tool definitions · —/,
    ],
    ["scaled estimates", known(10000, "x".repeat(80000)), /scaled to observed occupancy/],
    ["clamped geometry", known(150000), /Observed occupancy: 150\.0%/],
  ] as const)("Context composition wording: %s", (_, sample, description) => {
    render(<CockpitContextComposition sample={sample} />);
    expect(screen.getByRole("region")).toHaveAccessibleDescription(description);
  });

  it("shows one compact total capacity in the chart and exposes its meaning in tokens", () => {
    const view = render(<CockpitContextComposition sample={{ ...known(0), capacity: 999 }} />);
    const widget = screen.getByRole("region", { name: "Context composition" });
    for (const [capacity, label] of [
      [999, "999"],
      [128500, "129K"],
      [1000000, "1M"],
    ] as const) {
      view.rerender(<CockpitContextComposition sample={{ ...known(0), capacity }} />);
      const overlay = screen.getByText(label, { selector: ".cockpit-context-capacity" });
      expect(overlay).toBeVisible();
      expect(overlay).not.toHaveAttribute("tabindex");
      expect(overlay.parentElement?.querySelector("svg")).toBeInTheDocument();
      expect(overlay.parentElement).toHaveAttribute("aria-hidden", "true");
      expect(widget).toHaveAccessibleDescription(new RegExp(`${label} tokens`));
      expect(rows()).toEqual(["empty:100.0%"]);
    }
  });

  it("groups a real remainder into one matching Other tile/row and cleans mounted ranking disclosures", () => {
    const sample = weighted();
    sample.estimate!.weights.readMaterial = 29800;
    sample.estimate!.weights.images = 100;
    const view = render(<CockpitContextComposition sample={sample} />);
    expect(rows()).toEqual([
      "empty:50.0%",
      "readMaterial:29.8%",
      "instructions:10.0%",
      "conversation:10.0%",
      "other:0.2%",
    ]);
    const other = document.querySelector("rect[data-category='other']")!;
    expect(Number(other.getAttribute("width")) * Number(other.getAttribute("height"))).toBeCloseTo(
      24,
      8,
    );
    expect(row("Other").style.getPropertyValue("--context-color")).toBe(other.getAttribute("fill"));
    fireEvent.mouseEnter(other);
    expect(screen.getByRole("tooltip")).toHaveTextContent(
      "Other · 0.2% Includes Tool definitions · 0.1%; attachments · 0.1%.",
    );
    fireEvent.focus(row("Other"));
    const previousDescription = row("Other").getAttribute("aria-describedby")!;
    expect(screen.getByRole("tooltip").id).toBe(previousDescription);
    view.rerender(<CockpitContextComposition sample={weighted()} />);
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(screen.queryByText("Other", { selector: "dt" })).toBeNull();
    expect(document.getElementById(previousDescription)).toBeNull();
    view.rerender(<CockpitContextComposition sample={sample} />);
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(document.querySelectorAll("dl > div")).toHaveLength(5);
    const ranked = structuredClone(sample);
    ranked.estimate!.weights.tools = 30000;
    view.rerender(<CockpitContextComposition sample={ranked} />);
    expect(rows()[1]).toMatch(/^tools:/);
    expect(document.querySelectorAll("rect[data-category]")).toHaveLength(5);
  });

  it("sorts top four including Free, keeps canonical ties and reserves omitted 0.1% area", () => {
    const sample = weighted();
    const before = JSON.stringify(sample);
    render(<CockpitContextComposition sample={sample} />);
    expect(rows()).toEqual([
      "empty:50.0%",
      "readMaterial:29.9%",
      "instructions:10.0%",
      "conversation:10.0%",
    ]);
    expect(document.querySelectorAll("dl [tabindex='0']")).toHaveLength(4);
    expect(document.querySelectorAll("rect[data-category]")).toHaveLength(4);
    expect(document.querySelector("rect[data-category='tools']")).toBeNull();
    const area = Array.from(
      document.querySelectorAll("rect[data-category]"),
      (tile) => Number(tile.getAttribute("width")) * Number(tile.getAttribute("height")),
    ).reduce((a, b) => a + b, 0);
    expect(area).toBeCloseTo(11988, 8);
    expect(JSON.stringify(sample)).toBe(before);
    fireEvent.focus(row("Conversation"));
    expect(screen.getByRole("tooltip")).toHaveTextContent("10.0%");
  });

  it("keeps missing attribution accessible without extra category rows and compacts unavailable samples", () => {
    const view = render(
      <CockpitContextComposition sample={{ ...known(25000), estimate: estimateContext([]) }} />,
    );
    expect(rows()).toEqual(["empty:75.0%", "unattributed:25.0%"]);
    fireEvent.focus(row("Free"));
    expect(screen.getByRole("tooltip")).toBeVisible();
    view.rerender(<CockpitContextComposition sample={{ state: "unavailable" }} />);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    expect(rows()).toEqual(["unavailable:—"]);
  });

  it("preserves capacity values, tile areas, category colors and region identity without an empty header", () => {
    render(<CockpitContextComposition sample={known(25000, "x".repeat(80000))} />);
    const widget = screen.getByRole("region", { name: "Context composition" });
    expect(widget).not.toHaveAttribute("title");
    expect(widget.querySelector("header")).toBeNull();
    expect(rows()).toEqual(["empty:75.0%", "instructions:20.0%", "unattributed:5.0%"]);
    expect(screen.getByLabelText("Estimated shares of total model capacity").children).toHaveLength(
      3,
    );
    expect(widget.querySelectorAll("circle")).toHaveLength(0);
    const tiles = Array.from(widget.querySelectorAll<SVGRectElement>("rect[data-category]"));
    expect(tiles.map((tile) => tile.dataset.category)).toEqual([
      "empty",
      "instructions",
      "unattributed",
    ]);
    expect(
      tiles.map((tile) => Number(tile.getAttribute("width")) * Number(tile.getAttribute("height"))),
    ).toEqual([9000, 2400, 600]);
    for (const [index, label] of ["Free", "Instructions", "Unattributed"].entries()) {
      expect(row(label).style.getPropertyValue("--context-color")).toBe(
        tiles[index].getAttribute("fill"),
      );
    }
  });

  it("uses category IDs for matching tile/row disclosure and preserves hover/focus/Escape/blur/leave cleanup", async () => {
    const view = render(<CockpitContextComposition sample={known(25000, "x".repeat(80000))} />);
    for (const [id, label, value] of [
      ["empty", "Free", "75.0%"],
      ["instructions", "Instructions", "20.0%"],
      ["unattributed", "Unattributed", "5.0%"],
    ]) {
      const tile = document.querySelector(`rect[data-category='${id}']`)!;
      const element = row(label);
      expect(tile).not.toHaveAttribute("tabindex");
      expect(tile).not.toHaveAttribute("title");
      expect(element).not.toHaveAttribute("role", "button");
      fireEvent.mouseEnter(tile);
      const tooltip = screen.getByRole("tooltip");
      expect(tooltip).toHaveTextContent(value);
      expect(tooltip).toHaveAttribute("id", element.getAttribute("aria-describedby"));
      fireEvent.focus(element);
      expect(screen.getByRole("tooltip")).toBe(tooltip);
      fireEvent.keyDown(element, { key: "Escape" });
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
      fireEvent.focus(element);
      fireEvent.blur(element);
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    }
    fireEvent.mouseEnter(row("Free"));
    fireEvent.mouseLeave(row("Free"));
    fireEvent.mouseEnter(screen.getByRole("tooltip"));
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(screen.getByRole("tooltip")).toBeVisible();
    fireEvent.mouseLeave(screen.getByRole("tooltip"));
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    fireEvent.mouseEnter(row("Free"));
    fireEvent.mouseLeave(row("Free"));
    await waitFor(() => expect(screen.queryByRole("tooltip")).not.toBeInTheDocument());
    fireEvent.focus(row("Free"));
    view.unmount();
    expect(screen.queryByRole("tooltip", { hidden: true })).not.toBeInTheDocument();
  });

  it("removes tiny projected-zero rows and dismisses details on sample/identity changes", () => {
    const view = render(<CockpitContextComposition sample={known(100, "x".repeat(400))} />);
    const instructions = row("Instructions");
    fireEvent.focus(instructions);
    expect(screen.getByRole("tooltip")).toHaveTextContent("0.1%");
    expect(document.querySelector("rect[data-category='instructions']")).not.toBeNull();
    view.rerender(<CockpitContextComposition sample={known(1, "tiny")} />);
    expect(instructions).not.toBeInTheDocument();
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    expect(document.querySelector("rect[data-category='instructions']")).toBeNull();
    view.rerender(<CockpitContextComposition sample={known(25000, "x".repeat(80000))} />);
    fireEvent.mouseEnter(document.querySelector("rect[data-category='instructions']")!);
    view.rerender(<CockpitContextComposition sample={{ state: "unavailable" }} />);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("dismisses detached tooltips on scroll, resize and actual container reflow and cleans observers", () => {
    let observeChange: (() => void) | undefined;
    const disconnect = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          observeChange = callback;
        }
        observe() {}
        disconnect = disconnect;
      },
    );
    try {
      const view = render(<CockpitContextComposition sample={known(25000)} />);
      const element = row("Free");
      fireEvent.focus(element);
      fireEvent.scroll(document);
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
      fireEvent.focus(element);
      fireEvent.resize(window);
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
      fireEvent.focus(element);
      act(() => observeChange?.());
      expect(screen.getByRole("tooltip")).toBeInTheDocument();
      vi.spyOn(element, "getBoundingClientRect").mockReturnValue({
        x: 20,
        y: 40,
        width: 80,
        height: 20,
      } as DOMRect);
      act(() => observeChange?.());
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
      fireEvent.focus(element);
      const before = disconnect.mock.calls.length;
      view.unmount();
      expect(disconnect.mock.calls.length).toBeGreaterThan(before);
    } finally {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
  });

  it.each(["stale", "updating", "unavailable"] as const)(
    "retains accepted percentages and geometry with truthful %s freshness",
    (state) => {
      const sample = { ...known(25000, "x".repeat(80000)), sampledAt: 1234 };
      const retained = { ...sample, state };
      const before = JSON.stringify(retained);
      const view = render(<CockpitContextComposition sample={sample} />);
      const initial = geometry();
      const initialRows = rows();
      view.rerender(<CockpitContextComposition sample={retained} />);
      expect(geometry()).toEqual(initial);
      expect(initial).toHaveLength(3);
      expect(screen.getByText("100K")).toBeVisible();
      expect(row("Free")).toHaveTextContent("75.0%");
      const widget = screen.getByRole("region");
      const header = widget.querySelector("header");
      if (state === "unavailable") expect(header).toBeVisible();
      else expect(header).toBeNull();
      expect(widget.querySelector("[id][hidden]")).not.toBeVisible();
      expect(rows()).toEqual(initialRows);
      expect(JSON.stringify(retained)).toBe(before);
      view.rerender(<CockpitContextComposition sample={sample} />);
      expect(widget.querySelector("header")).toBeNull();
      expect(geometry()).toEqual(initial);
      expect(rows()).toEqual(initialRows);
    },
  );
  it.each(["stale", "updating", "unavailable"] as const)(
    "keeps never-known %s unavailable, not Free capacity",
    (state) => {
      render(<CockpitContextComposition sample={{ state }} />);
      expect(screen.getByLabelText("Context freshness: Unavailable")).toBeVisible();
      const widget = screen.getByRole("region");
      expect(widget.querySelector("[id][hidden]")).not.toBeVisible();
      expect(document.querySelectorAll("rect[data-category]")).toHaveLength(0);
      expect(document.querySelectorAll(".cockpit-context-placeholder")).toHaveLength(1);
      expect(document.querySelector(".cockpit-context-capacity")).not.toBeInTheDocument();
      expect(rows()).toEqual(["unavailable:—"]);
    },
  );
  it.each([null, { state: "updating", capacity: NaN, occupied: 0 }] as const)(
    "keeps missing or malformed aggregates unavailable without a visible updating suffix: %s",
    (sample) => {
      render(<CockpitContextComposition sample={sample} />);
      expect(screen.getByLabelText("Context freshness: Unavailable")).toBeVisible();
      expect(rows()).toEqual(["unavailable:—"]);
      expect(document.querySelector(".cockpit-context-placeholder")).toBeInTheDocument();
    },
  );
  it("shows accepted zero, scaling, Free zero and true overflow without losing numeric truth", () => {
    const view = render(<CockpitContextComposition sample={known(0)} />);
    expect(rows()).toEqual(["empty:100.0%"]);
    expect(document.querySelectorAll("rect[data-category]")).toHaveLength(1);
    expect(document.querySelector("rect[data-category='empty']")).toHaveAttribute("width", "120");
    expect(document.querySelector("rect[data-category='empty']")).toHaveAttribute("height", "100");
    view.rerender(<CockpitContextComposition sample={{ ...known(0), state: "updating" }} />);
    expect(rows()).toEqual(["empty:100.0%"]);
    expect(screen.getByRole("region").querySelector("header")).toBeNull();
    view.rerender(<CockpitContextComposition sample={known(10000, "x".repeat(80000))} />);
    expect(rows()).toEqual(["empty:90.0%", "instructions:10.0%"]);
    expect(document.querySelector(".cockpit-context-exception")).toBeNull();
    view.rerender(<CockpitContextComposition sample={known(100000)} />);
    expect(rows()).toEqual(["unattributed:100.0%"]);
    view.rerender(<CockpitContextComposition sample={known(150000)} />);
    expect(screen.getByText("100K")).toBeVisible();
    expect(screen.getByRole("region")).toHaveAccessibleDescription(/150\.0%/);
    expect(document.querySelector(".cockpit-context-exception")).toBeVisible();
    expect(
      screen.getByLabelText("Clamped shares of occupied total (over capacity)"),
    ).toBeInTheDocument();
    expect(rows()).toEqual(["unattributed:100.0%"]);
    expect(document.querySelector("rect[data-category='empty']")).toBeNull();
    view.rerender(<CockpitContextComposition sample={known(10000)} />);
    expect(rows()).toEqual(["empty:90.0%", "unattributed:10.0%"]);
    view.rerender(<CockpitContextComposition sample={{ ...known(25000), capacity: NaN }} />);
    expect(document.querySelector(".cockpit-context-placeholder")).toBeInTheDocument();
  });
  it("retains unsupported reset loadout exceptions and unknown rows", () => {
    render(
      <CockpitContextComposition
        sample={{
          ...known(25000),
          estimate: estimateContext([{ role: "system", content: "new", replace: true }]),
        }}
      />,
    );
    expect(document.querySelector(".cockpit-context-exception")).toBeVisible();
    expect(rows()).toEqual(["empty:75.0%", "unattributed:25.0%"]);
  });
});
