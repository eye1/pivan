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
const row = (label: string) => screen.getByText(label).parentElement!;
const rows = () =>
  Array.from(document.querySelectorAll("dl > div"), (element) => element.textContent);
const geometry = () =>
  Array.from(document.querySelectorAll("rect[data-category]"), (tile) => tile.outerHTML);

// Explicit aggregate weights keep ordering fixtures independent of estimator heuristics.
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
      readMaterial: 20000,
      injected: 0,
      summaries: 0,
      images: 9900,
    },
  },
});

describe("accessible capacity composition", () => {
  it("sorts numeric rows including Free, keeps canonical ties and 0.1%, and hides only projected known zero", () => {
    const sample = weighted();
    const before = JSON.stringify(sample);
    render(<CockpitContextComposition sample={sample} />);
    expect(rows()).toEqual([
      "Free50.0%",
      "Read material20.0%",
      "Instructions10.0%",
      "Conversation10.0%",
      "attachments9.9%",
      "Tool definitions0.1%",
    ]);
    expect(document.querySelectorAll("dl [tabindex='0']")).toHaveLength(6);
    expect(screen.queryByText("Unattributed")).not.toBeInTheDocument();
    expect(screen.queryByText("Tool activity")).not.toBeInTheDocument();
    expect(JSON.stringify(sample)).toBe(before);
    fireEvent.focus(row("attachments"));
    expect(screen.getByRole("tooltip")).toHaveTextContent("attachments · 9.9%");
  });

  it("puts unknown dash rows last in canonical order, including entirely unavailable samples", () => {
    const view = render(
      <CockpitContextComposition sample={{ ...known(25000), estimate: estimateContext([]) }} />,
    );
    expect(rows()).toEqual([
      "Free75.0%",
      "Unattributed25.0%",
      "Instructions—",
      "Tool definitions—",
    ]);
    expect(screen.getByRole("region")).toHaveAccessibleDescription(
      "Estimated context composition. Partial attribution.",
    );
    fireEvent.focus(row("Instructions"));
    expect(screen.getByRole("tooltip")).toHaveTextContent("Instructions · —");
    view.rerender(<CockpitContextComposition sample={{ state: "unavailable" }} />);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    expect(rows()).toEqual([
      "Instructions—",
      "Tool definitions—",
      "Conversation—",
      "Tool activity—",
      "Read material—",
      "Injected context—",
      "Summaries—",
      "attachments—",
      "Unattributed—",
      "Free—",
    ]);
  });

  it("preserves capacity values, tile areas, category colors and region identity without Used or empty header", () => {
    render(<CockpitContextComposition sample={known(25000, "x".repeat(80000))} />);
    const widget = screen.getByRole("region", { name: "Context composition" });
    expect(widget).toHaveAccessibleDescription("Estimated context composition.");
    expect(widget).not.toHaveAttribute("title");
    expect(widget).not.toHaveTextContent("Used");
    expect(widget.querySelector("header")).toBeNull();
    expect(widget.querySelector(".cockpit-context-used")).toBeNull();
    expect(widget.querySelector(".cockpit-context-basis")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Context composition" })).toBeNull();
    expect(rows()).toEqual(["Free75.0%", "Instructions20.0%", "Unattributed5.0%"]);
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
    expect(widget.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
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
      expect(element).toHaveAccessibleDescription(`${label} · ${value}`);
      fireEvent.mouseEnter(tile);
      expect(screen.getByRole("tooltip")).toHaveTextContent(`${label} · ${value}`);
      fireEvent.focus(element);
      expect(screen.getByRole("tooltip")).toHaveAttribute(
        "id",
        element.getAttribute("aria-describedby"),
      );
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
    expect(screen.getByRole("tooltip")).toHaveTextContent("Free · 75.0%");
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
    expect(screen.getByRole("tooltip")).toHaveTextContent("Instructions · 0.1%");
    expect(document.querySelector("rect[data-category='instructions']")).not.toBeNull();
    view.rerender(<CockpitContextComposition sample={known(1, "tiny")} />);
    expect(instructions).not.toBeInTheDocument();
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    expect(document.querySelector("rect[data-category='instructions']")).toBeNull();
    view.rerender(<CockpitContextComposition sample={known(25000, "x".repeat(80000))} />);
    fireEvent.mouseEnter(document.querySelector("rect[data-category='instructions']")!);
    view.rerender(<CockpitContextComposition sample={{ state: "unavailable" }} />);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    expect(row("Instructions")).toHaveAccessibleDescription("Instructions · —");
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
      expect(row("Free")).toHaveTextContent("75.0%");
      const freshness =
        state === "updating"
          ? "Updating"
          : state === "unavailable"
            ? "Stale · read unavailable"
            : "Stale";
      const widget = screen.getByRole("region");
      if (state === "stale") {
        expect(widget.querySelector("header")).toBeNull();
        expect(screen.getByText("Estimated context composition. Stale.")).not.toBeVisible();
        expect(screen.queryByLabelText(/^Context freshness:/)).toBeNull();
      } else {
        const visibleStatus = state === "updating" ? "Updating" : "Read unavailable";
        expect(screen.getByLabelText(`Context freshness: ${visibleStatus}`)).toBeVisible();
        expect(widget.querySelector("header")).not.toHaveTextContent("Stale");
      }
      expect(widget).toHaveAccessibleDescription(`Estimated context composition. ${freshness}.`);
      expect(rows()).toEqual(initialRows);
      expect(JSON.stringify(retained)).toBe(before);
      view.rerender(<CockpitContextComposition sample={sample} />);
      expect(widget.querySelector("header")).toBeNull();
      expect(widget).toHaveAccessibleDescription("Estimated context composition.");
      expect(geometry()).toEqual(initial);
      expect(rows()).toEqual(initialRows);
    },
  );
  it.each(["stale", "updating", "unavailable"] as const)(
    "keeps never-known %s unavailable, not Free capacity",
    (state) => {
      render(<CockpitContextComposition sample={{ state }} />);
      expect(
        screen.getByLabelText(
          `Context freshness: ${state === "updating" ? "Unavailable · Updating" : "Unavailable"}`,
        ),
      ).toBeVisible();
      expect(row("Free")).toHaveTextContent("—");
      expect(document.querySelectorAll("rect[data-category]")).toHaveLength(0);
      expect(document.querySelectorAll(".cockpit-context-placeholder")).toHaveLength(1);
      expect(rows()).toHaveLength(10);
    },
  );
  it("shows accepted zero, scaling, Free zero and true overflow without losing numeric truth", () => {
    const view = render(<CockpitContextComposition sample={known(0)} />);
    expect(rows()).toEqual(["Free100.0%"]);
    expect(document.querySelectorAll("rect[data-category]")).toHaveLength(1);
    expect(document.querySelector("rect[data-category='empty']")).toHaveAttribute("width", "120");
    expect(document.querySelector("rect[data-category='empty']")).toHaveAttribute("height", "100");
    view.rerender(<CockpitContextComposition sample={known(10000, "x".repeat(80000))} />);
    expect(rows()).toEqual(["Free90.0%", "Instructions10.0%"]);
    expect(document.querySelector(".cockpit-context-exception")).toBeNull();
    expect(screen.getByRole("region")).toHaveAccessibleDescription(
      "Estimated context composition. Category estimates scaled to observed occupancy; Free unchanged.",
    );
    view.rerender(<CockpitContextComposition sample={known(100000)} />);
    expect(rows()).toEqual(["Unattributed100.0%"]);
    view.rerender(<CockpitContextComposition sample={known(150000)} />);
    expect(screen.getByRole("region")).toHaveAccessibleDescription(
      "Estimated context composition. Observed occupancy: 150.0%.",
    );
    expect(screen.getByRole("region")).toHaveTextContent("Over capacity · chart clamped");
    expect(
      screen.getByLabelText("Clamped shares of occupied total (over capacity)"),
    ).toBeInTheDocument();
    expect(rows()).toEqual(["Unattributed100.0%"]);
    expect(document.querySelector("rect[data-category='empty']")).toBeNull();
    view.rerender(<CockpitContextComposition sample={known(10000)} />);
    expect(rows()).toEqual(["Free90.0%", "Unattributed10.0%"]);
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
    expect(screen.getByRole("region")).toHaveTextContent("Loadout unavailable");
    expect(row("Instructions")).toHaveTextContent("—");
    expect(row("Tool definitions")).toHaveTextContent("—");
  });
});
