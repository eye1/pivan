import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { CockpitActivityTiming } from "../features/cockpit/ui/CockpitActivityTiming";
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
it("renders adjacent peer charts inside one summary with the same sampled Total and exclusive categories", () => {
  render(
    <CockpitCallStatistics
      includeActivityTiming
      timing={timing}
      elapsed={{ ms: 100000, label: "1m 40s" }}
    />,
  );
  const original = within(screen.getByLabelText("Timing breakdown"));
  const activityRegion = screen.getByLabelText("Activity timing");
  const activity = within(activityRegion);
  const layout = document.querySelector<HTMLElement>(".cockpit-call-statistics-layout")!;
  expect(layout.children[1]).toBe(screen.getByLabelText("Timing breakdown"));
  expect(layout.children[2]).toBe(activityRegion);
  expect(layout.children[3]).toBe(screen.getByLabelText("Context composition"));
  expect(document.querySelectorAll(".cockpit-session-widget")).toHaveLength(1);
  expect(layout.querySelector(".cockpit-timing-heading, .cockpit-timing-coverage")).toBeNull();
  expect(within(layout).queryByText("Session timing")).toBeNull();
  expect(within(layout).queryByText("Activity timing")).toBeNull();
  for (const chart of layout.querySelectorAll<HTMLElement>(".cockpit-timing-chart")) {
    expect(chart).toHaveAccessibleDescription(/Partial coverage: unsplit output/);
  }
  expect(original.getByText("Model wait").nextElementSibling?.textContent).toBe("30s");
  expect(original.getByText("Model stream").nextElementSibling?.textContent).toBe("30s");
  for (const chart of [original, activity])
    expect(chart.getByText("Operator wait").closest("dl")).not.toHaveTextContent("%");
  fireEvent.focus(original.getByText("Model wait").parentElement!);
  expect(screen.getByRole("tooltip")).toHaveTextContent("Model wait · 30s (30.0%)");
  fireEvent.keyDown(document, { key: "Escape" });
  for (const [name, value] of [
    ["Total", "1m 40s"],
    ["Model wait", "30s"],
    ["Tools", "15s"],
    ["Messages", "15s"],
    ["Operator wait", "15s"],
    ["Unknown", "25s"],
  ])
    expect(activity.getByText(name).nextElementSibling?.textContent).toBe(value);
  expect(within(layout).queryByText("Partial coverage · some output unsplit")).toBeNull();
  expect(activity.queryByText("Thinking / model wait")).toBeNull();
  fireEvent.focus(activity.getByText("Model wait").parentElement!);
  expect(screen.getByRole("tooltip")).toHaveTextContent("Model wait · 30s (30.0%)");
  fireEvent.keyDown(document, { key: "Escape" });
  fireEvent.focus(activity.getByText("Tools").parentElement!);
  expect(screen.getByRole("tooltip")).toHaveTextContent("Tools · 15s (15.0%)");
  expect(screen.getByRole("tooltip")).toHaveTextContent(
    "Tool-argument generation plus the exclusive union of confirmed execution",
  );
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("tooltip")).toBeNull();
  expect(document.querySelector("[aria-live]")).toBeNull();
});
it("uses lower-bound common coverage and unavailable Messages for coarse legacy, not fabricated zero", () => {
  const legacy = { ...timing, totals: { wait: 20000, stream: 40000, tool: 10000, idle: 15000 } };
  render(
    <CockpitActivityTiming totals={legacy.totals} elapsed={{ ms: 100000, label: "1m 40s" }} />,
  );
  expect(screen.getByText("Unknown").nextElementSibling?.textContent).toBe("55s");
  fireEvent.focus(screen.getByText("Unknown").parentElement!);
  expect(screen.getByRole("tooltip")).toHaveTextContent("Unknown · 55s (55.0%)");
  expect(screen.getByText("Messages").nextElementSibling).toHaveTextContent("—");
  expect(document.querySelector(".cockpit-timing-chart")).toHaveAccessibleDescription(
    /Partial coverage: unsplit output/,
  );
  expect(screen.queryByText("Partial coverage · some output unsplit")).toBeNull();
  expect(document.querySelector('.cockpit-timing-slice[data-timing-category="stream"]')).toBeNull();
});
it("does not draw plausible geometry from corrupt fine coverage", () => {
  render(
    <CockpitActivityTiming
      totals={{ ...timing.totals, split: { thinking: 90000, text: 0, arguments: 0 } }}
      elapsed={{ ms: 100000, label: "1m 40s" }}
    />,
  );
  expect(document.querySelectorAll(".cockpit-timing-slice")).toHaveLength(0);
  expect(screen.getByText("Unknown").nextElementSibling).toHaveTextContent("—");
});
