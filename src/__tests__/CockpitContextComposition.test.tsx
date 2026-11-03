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
    expect(
      Array.from(widget.querySelectorAll("circle[stroke-dasharray]"), (circle) =>
        circle.getAttribute("stroke-dasharray"),
      ),
    ).toEqual(["20 80", "5 95", "75 25"]);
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
      expect(document.querySelectorAll(".cockpit-context-donut circle").length).toBeGreaterThan(1);
    },
  );
  it.each(["stale", "updating", "unavailable"] as const)(
    "keeps never-known %s unavailable, not Empty",
    (state) => {
      render(<CockpitContextComposition sample={{ state }} />);
      expect(screen.getByRole("region")).toHaveTextContent("Unavailable");
      expect(screen.getByText("Empty / remaining").parentElement).toHaveTextContent("—");
      expect(document.querySelectorAll(".cockpit-context-donut circle")).toHaveLength(1);
    },
  );
  it("shows known zero, scaling and true overflow explicitly", () => {
    const view = render(<CockpitContextComposition sample={known(0)} />);
    expect(screen.getByText("Empty / remaining").parentElement).toHaveTextContent("100.0%");
    view.rerender(<CockpitContextComposition sample={known(10000, "x".repeat(80000))} />);
    expect(screen.getByRole("region")).toHaveTextContent("Scaled to occupancy");
    view.rerender(<CockpitContextComposition sample={known(150000)} />);
    expect(screen.getByRole("region")).toHaveTextContent("150.0%");
    expect(screen.getByRole("region")).toHaveTextContent("Over capacity · chart clamped");
    expect(
      screen.getByLabelText("Clamped shares of occupied total (over capacity)"),
    ).toBeInTheDocument();
    expect(screen.getByText("Empty / remaining").parentElement).toHaveTextContent("0.0%");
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
