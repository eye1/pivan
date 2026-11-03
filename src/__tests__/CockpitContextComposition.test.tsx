import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CockpitContextComposition } from "../features/cockpit/ui/CockpitContextComposition";
import { estimateContext, type ContextComposition } from "../shared/contextComposition";

const known = (occupied: number, content = ""): ContextComposition => ({
  state: "known",
  capacity: 100000,
  occupied,
  estimate: estimateContext([{ role: "system", content, toolsAdded: [] }]),
});

describe("accessible capacity composition", () => {
  it("labels every exclusive category and basis; not a used-token-normalized chart", () => {
    render(<CockpitContextComposition sample={known(25000, "x".repeat(80000))} />);
    const widget = screen.getByRole("region", { name: "Context composition" });
    expect(widget).toHaveTextContent("Estimated");
    expect(screen.getByText("Instructions").parentElement).toHaveTextContent("20.0%");
    expect(screen.getByText("Unattributed occupied").parentElement).toHaveTextContent("5.0%");
    expect(screen.getByText("Empty / remaining").parentElement).toHaveTextContent("75.0%");
    expect(screen.getByLabelText("Estimated shares of total model capacity").children).toHaveLength(
      10,
    );
    expect(widget.querySelector(".cockpit-context-basis")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Context composition" })).toBeNull();
    expect(screen.getByLabelText("Context freshness: Estimated")).toBeInTheDocument();
    expect(widget.querySelector(".cockpit-context-used")).toHaveTextContent("Used 25.0%");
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
    for (const tile of tiles) {
      const label =
        tile.dataset.category === "empty"
          ? "Empty / remaining"
          : tile.dataset.category === "instructions"
            ? "Instructions"
            : "Unattributed occupied";
      expect(screen.getByText(label).parentElement?.style.getPropertyValue("--context-color")).toBe(
        tile.getAttribute("fill"),
      );
    }
    expect(widget.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });
  it.each(["stale", "updating", "unavailable"] as const)(
    "retains accepted percentages with truthful freshness in %s",
    (state) => {
      render(<CockpitContextComposition sample={{ ...known(25000), state }} />);
      expect(screen.getByText("Empty / remaining").parentElement).toHaveTextContent("75.0%");
      expect(screen.getByRole("region")).toHaveTextContent(
        state === "updating" ? "Updating" : "Stale",
      );
      expect(screen.getByRole("region")).toHaveTextContent("Estimated");
      const initial = Array.from(
        document.querySelectorAll("rect[data-category]"),
        (tile) => tile.outerHTML,
      );
      expect(initial).toHaveLength(2);
      expect(screen.getByText("Used").parentElement).toHaveTextContent("25.0%");
    },
  );
  it.each(["stale", "updating", "unavailable"] as const)(
    "keeps never-known %s unavailable, not Empty",
    (state) => {
      render(<CockpitContextComposition sample={{ state }} />);
      expect(screen.getByRole("region")).toHaveTextContent("Unavailable");
      expect(screen.getByText("Empty / remaining").parentElement).toHaveTextContent("—");
      expect(document.querySelectorAll("rect[data-category]")).toHaveLength(0);
      expect(document.querySelectorAll(".cockpit-context-placeholder")).toHaveLength(1);
      expect(document.querySelector(".cockpit-context-used")).toHaveTextContent("Used —");
    },
  );
  it("shows known zero, scaling and true overflow explicitly", () => {
    const view = render(<CockpitContextComposition sample={known(0)} />);
    expect(screen.getByText("Empty / remaining").parentElement).toHaveTextContent("100.0%");
    expect(document.querySelectorAll("rect[data-category]")).toHaveLength(1);
    expect(document.querySelector("rect[data-category='empty']")).toHaveAttribute("width", "120");
    expect(document.querySelector("rect[data-category='empty']")).toHaveAttribute("height", "100");
    view.rerender(<CockpitContextComposition sample={known(10000, "x".repeat(80000))} />);
    expect(screen.getByRole("region")).toHaveTextContent("Scaled to occupancy");
    view.rerender(<CockpitContextComposition sample={known(150000)} />);
    expect(screen.getByRole("region")).toHaveTextContent("150.0%");
    expect(screen.getByRole("region")).toHaveTextContent("Over capacity · chart clamped");
    expect(
      screen.getByLabelText("Clamped shares of occupied total (over capacity)"),
    ).toBeInTheDocument();
    expect(screen.getByText("Empty / remaining").parentElement).toHaveTextContent("0.0%");
    expect(document.querySelector("rect[data-category='empty']")).toBeNull();
  });
  it("preserves geometry across transient states and replaces it on accepted decrease", () => {
    const sample = known(25000, "x".repeat(80000));
    const view = render(<CockpitContextComposition sample={sample} />);
    const geometry = () =>
      Array.from(document.querySelectorAll("rect[data-category]"), (tile) => tile.outerHTML);
    const initial = geometry();
    for (const state of ["stale", "updating", "unavailable"] as const) {
      view.rerender(<CockpitContextComposition sample={{ ...sample, state }} />);
      expect(geometry()).toEqual(initial);
    }
    view.rerender(<CockpitContextComposition sample={known(10000)} />);
    expect(geometry()).not.toEqual(initial);
    expect(document.querySelector(".cockpit-context-used")).toHaveTextContent("10.0%");
    view.rerender(<CockpitContextComposition sample={{ ...sample, capacity: NaN }} />);
    expect(document.querySelector(".cockpit-context-placeholder")).toBeInTheDocument();
  });
  it("does not misrepresent unobservable legacy/reset loadout as known zero", () => {
    const view = render(
      <CockpitContextComposition sample={{ ...known(25000), estimate: estimateContext([]) }} />,
    );
    expect(screen.getByText("Instructions").parentElement).toHaveTextContent("—");
    expect(screen.getByText("Tool definitions").parentElement).toHaveTextContent("—");
    expect(screen.getByRole("region")).toHaveTextContent("partial attribution");
    view.rerender(
      <CockpitContextComposition
        sample={{
          ...known(25000),
          estimate: estimateContext([{ role: "system", content: "new", replace: true }]),
        }}
      />,
    );
    expect(screen.getByRole("region")).toHaveTextContent("Loadout unavailable");
  });
});
