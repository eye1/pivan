import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { CockpitCallStatistics } from "../features/cockpit/ui/CockpitCallStatistics";
import type { PiSessionTiming } from "../shared/piSessionTiming";

afterEach(cleanup);
const timing: PiSessionTiming = {
  totals: {
    wait: 20000,
    stream: 40000,
    tool: 10000,
    idle: 15000,
    split: { thinking: 10000, text: 15000, arguments: 5000 },
  },
  phase: null,
  boundaryAt: 0,
  modelPhase: null,
  pendingIdle: null,
};

it("renders one corrected timing chart between metrics and context", () => {
  render(<CockpitCallStatistics timing={timing} elapsed={{ ms: 100000, label: "1m 40s" }} />);
  const originalRegion = screen.getByLabelText("Timing breakdown");
  const original = within(originalRegion);
  const layout = document.querySelector<HTMLElement>(".cockpit-call-statistics-layout")!;
  expect(layout.children).toHaveLength(3);
  expect(layout.children[1]).toBe(originalRegion);
  expect(layout.children[2]).toBe(screen.getByLabelText("Context composition"));
  expect(screen.queryByLabelText("Activity timing")).toBeNull();
  expect(screen.queryByLabelText("Activity timing breakdown")).toBeNull();
  expect(layout.querySelector(".cockpit-timing-heading, .cockpit-timing-coverage")).toBeNull();
  expect(within(layout).queryByText("Session timing")).toBeNull();
  expect(within(layout).queryByText("Activity timing")).toBeNull();
  expect(layout.querySelector<HTMLElement>(".cockpit-timing-chart")).toHaveAccessibleDescription(
    /Partial coverage: unsplit output/,
  );
  expect(original.getByText("Model wait").nextElementSibling?.textContent).toBe("30s");
  expect(original.getByText("Model stream").nextElementSibling?.textContent).toBe("30s");
  expect(original.getByText("Operator wait").closest("dl")).not.toHaveTextContent("%");
  fireEvent.focus(original.getByText("Model wait").parentElement!);
  expect(screen.getByRole("tooltip")).toHaveTextContent("Model wait · 30s (30.0%)");
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("tooltip")).toBeNull();
  expect(document.querySelector("[aria-live]")).toBeNull();
});
