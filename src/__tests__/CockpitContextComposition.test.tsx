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

describe("accessible capacity composition", () => {
  it("dismisses detached tooltips on scrolling, window resize and container reflow, cleaning observers on unmount", () => {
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
      const header = document.querySelector<HTMLElement>(".cockpit-context-used")!;
      fireEvent.focus(header);
      fireEvent.scroll(document);
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
      fireEvent.focus(header);
      fireEvent.resize(window);
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
      fireEvent.focus(header);
      act(() => observeChange?.());
      expect(screen.getByRole("tooltip")).toBeInTheDocument();
      vi.spyOn(header, "getBoundingClientRect").mockReturnValue({
        x: 20,
        y: 40,
        width: 80,
        height: 20,
      } as DOMRect);
      act(() => observeChange?.());
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
      fireEvent.focus(header);
      const beforeUnmount = disconnect.mock.calls.length;
      view.unmount();
      expect(disconnect.mock.calls.length).toBeGreaterThan(beforeUnmount);
    } finally {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
  });
  it("discloses the quiet header on pointer and keyboard focus with Escape/blur cleanup", async () => {
    const view = render(<CockpitContextComposition sample={known(10000, "x".repeat(80000))} />);
    const header = document.querySelector<HTMLElement>(".cockpit-context-used")!;
    expect(header).not.toHaveAttribute("title");
    fireEvent.mouseEnter(header);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Estimated context composition.");
    expect(screen.getByRole("tooltip")).toHaveTextContent("scaled to observed occupancy");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    fireEvent.focus(header);
    expect(screen.getByRole("tooltip")).toHaveAttribute(
      "id",
      header.getAttribute("aria-describedby"),
    );
    fireEvent.blur(header);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    fireEvent.mouseEnter(header);
    fireEvent.mouseLeave(header);
    await waitFor(() => expect(screen.queryByRole("tooltip")).not.toBeInTheDocument());
    fireEvent.mouseEnter(header);
    view.unmount();
    expect(screen.queryByRole("tooltip", { hidden: true })).not.toBeInTheDocument();
  });

  it("uses category IDs, not sorted tile indices or pixel areas, for matching tile/legend disclosure", async () => {
    render(<CockpitContextComposition sample={known(25000, "x".repeat(80000))} />);
    const legend = screen.getByLabelText("Estimated shares of total model capacity");
    for (const [id, label, value] of [
      ["empty", "Empty / remaining", "75.0%"],
      ["instructions", "Instructions", "20.0%"],
      ["unattributed", "Unattributed occupied", "5.0%"],
    ]) {
      const tile = document.querySelector(`rect[data-category='${id}']`)!;
      const row = screen.getByText(label).parentElement!;
      expect(tile).not.toHaveAttribute("tabindex");
      expect(tile).not.toHaveAttribute("title");
      fireEvent.mouseEnter(tile);
      expect(screen.getByRole("tooltip")).toHaveTextContent(`${label} · ${value}`);
      fireEvent.mouseEnter(row);
      expect(screen.getByRole("tooltip")).toHaveTextContent(`${label} · ${value}`);
      expect(row).toHaveAccessibleDescription(`${label} · ${value}`);
      expect(row).not.toHaveAttribute("role", "button");
      fireEvent.focus(row);
      expect(screen.getByRole("tooltip")).toHaveAttribute(
        "id",
        row.getAttribute("aria-describedby"),
      );
      fireEvent.keyDown(row, { key: "Escape" });
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    }
    expect(legend.querySelectorAll("[tabindex='0']")).toHaveLength(10);
    fireEvent.mouseEnter(screen.getByText("Conversation").parentElement!);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Conversation · 0.0%");
    fireEvent.mouseLeave(screen.getByText("Conversation").parentElement!);
    // The short disclosure remains reachable while moving from its trigger onto it.
    fireEvent.mouseEnter(screen.getByRole("tooltip"));
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(screen.getByRole("tooltip")).toHaveTextContent("Conversation · 0.0%");
    fireEvent.mouseLeave(screen.getByRole("tooltip"));
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("supports tiny/zero/unknown categories and drops open disclosure on changed data or identity", () => {
    const sample = known(1, "tiny");
    const view = render(<CockpitContextComposition sample={sample} />);
    const instructions = screen.getByText("Instructions").parentElement!;
    expect(document.querySelector("rect[data-category='instructions']")).toBeNull();
    fireEvent.focus(instructions);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Instructions · 0.0%");
    view.rerender(<CockpitContextComposition sample={known(25000, "x".repeat(80000))} />);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    expect(instructions).toHaveAccessibleDescription("Instructions · 20.0%");
    fireEvent.mouseEnter(document.querySelector("rect[data-category='instructions']")!);
    view.rerender(<CockpitContextComposition sample={{ state: "unavailable" }} />);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    expect(instructions).toHaveAccessibleDescription("Instructions · —");
    fireEvent.focus(instructions);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Instructions · —");
    view.rerender(
      <CockpitContextComposition sample={{ ...known(25000), estimate: estimateContext([]) }} />,
    );
    expect(instructions).toHaveAccessibleDescription("Instructions · —");
    expect(screen.getByText("Tool definitions").parentElement).toHaveAccessibleDescription(
      "Tool definitions · —",
    );
    view.unmount();
    expect(screen.queryByRole("tooltip", { hidden: true })).not.toBeInTheDocument();
  });
  it("labels every exclusive category and basis; not a used-token-normalized chart", () => {
    render(<CockpitContextComposition sample={known(25000, "x".repeat(80000))} />);
    const widget = screen.getByRole("region", { name: "Context composition" });
    expect(widget).not.toHaveTextContent("Estimated");
    expect(widget).not.toHaveAttribute("title");
    expect(screen.getByText("Instructions").parentElement).toHaveTextContent("20.0%");
    expect(screen.getByText("Unattributed occupied").parentElement).toHaveTextContent("5.0%");
    expect(screen.getByText("Empty / remaining").parentElement).toHaveTextContent("75.0%");
    expect(screen.getByLabelText("Estimated shares of total model capacity").children).toHaveLength(
      10,
    );
    expect(widget.querySelector(".cockpit-context-basis")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Context composition" })).toBeNull();
    const header = widget.querySelector(".cockpit-context-used")!;
    expect(header).toHaveAttribute("tabindex", "0");
    expect(header).toHaveAccessibleDescription("Estimated context composition.");
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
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
      expect(document.querySelector(".cockpit-context-used")).toHaveAccessibleDescription(
        `Estimated context composition. ${state === "updating" ? "Updating" : state === "unavailable" ? "Stale · read unavailable" : "Stale"}.`,
      );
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
    expect(screen.getByRole("region")).not.toHaveTextContent("Scaled to occupancy");
    expect(document.querySelector(".cockpit-context-exception")).toBeNull();
    expect(document.querySelector(".cockpit-context-used")).toHaveAccessibleDescription(
      "Estimated context composition. Category estimates scaled to observed occupancy; Empty unchanged.",
    );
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
    expect(screen.getByRole("region")).not.toHaveTextContent("partial attribution");
    expect(document.querySelector(".cockpit-context-used")).toHaveAccessibleDescription(
      "Estimated context composition. Partial attribution.",
    );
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
