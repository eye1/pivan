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
it("renders distinct widgets with the same Total and exclusive supported categories", () => {
  render(
    <>
      <CockpitCallStatistics timing={timing} elapsed={{ ms: 100000, label: "1m 40s" }} />
      <CockpitActivityTiming timing={timing} elapsed={{ ms: 100000, label: "1m 40s" }} />
    </>,
  );
  const original = within(screen.getByLabelText("Timing breakdown"));
  const activity = within(screen.getByLabelText("Activity timing"));
  expect(original.getByText("Model wait").nextElementSibling).toHaveTextContent("30s (30.0%)");
  expect(original.getByText("Model stream").nextElementSibling).toHaveTextContent("30s (30.0%)");
  for (const [name, value] of [
    ["Total", "1m 40s"],
    ["Thinking / model wait", "30s (30.0%)"],
    ["Tools", "15s (15.0%)"],
    ["Messages", "15s (15.0%)"],
    ["Operator wait", "15s (15.0%)"],
    ["Unknown", "25s (25.0%)"],
  ])
    expect(activity.getByText(name).nextElementSibling).toHaveTextContent(value);
  expect(activity.getByText("Partial coverage · some output unsplit")).toBeVisible();
  fireEvent.focus(activity.getByText("Tools").parentElement!);
  expect(screen.getByRole("tooltip")).toHaveTextContent(
    "Tool-argument generation plus the exclusive union of confirmed execution",
  );
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("tooltip")).toBeNull();
  expect(document.querySelector("[aria-live]")).toBeNull();
});
it("uses lower-bound common coverage and unavailable Messages for coarse legacy, not fabricated zero", () => {
  const legacy = { ...timing, totals: { wait: 20000, stream: 40000, tool: 10000, idle: 15000 } };
  render(<CockpitActivityTiming timing={legacy} elapsed={{ ms: 100000, label: "1m 40s" }} />);
  expect(screen.getByText("Unknown").nextElementSibling).toHaveTextContent("55s (55.0%)");
  expect(screen.getByText("Messages").nextElementSibling).toHaveTextContent("—");
  expect(document.querySelector('.cockpit-timing-slice[data-timing-category="stream"]')).toBeNull();
});
it("does not draw plausible geometry from corrupt fine coverage", () => {
  render(
    <CockpitActivityTiming
      timing={{
        ...timing,
        totals: { ...timing.totals, split: { thinking: 90000, text: 0, arguments: 0 } },
      }}
      elapsed={{ ms: 100000, label: "1m 40s" }}
    />,
  );
  expect(document.querySelectorAll(".cockpit-timing-slice")).toHaveLength(0);
  expect(screen.getByText("Unknown").nextElementSibling).toHaveTextContent("—");
});
