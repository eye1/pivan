import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { PiHarnessStatusBar } from "../features/session-interaction/ui/PiHarnessStatusBar";
import { CockpitGeneralSessionStatusRow } from "../features/cockpit/ui/CockpitGeneralSessionStatusRow";
import type { PiResponseObservation } from "../shared/piResponseMeasurement";
import { measurementFixture } from "./factories/piResponseMeasurement";

const metrics = {
  currentModel: "fixture/model",
  currentThinkingLevel: "high",
  contextPct: 42,
  turnCount: 3,
  sessionCost: 0.21,
};
const elapsed = { label: "5s", ms: 5000 };

function surface(kind: "Session" | "Indicators", measurement?: PiResponseObservation | null) {
  return kind === "Session" ? (
    <PiHarnessStatusBar
      {...metrics}
      status="running"
      isCompacting={false}
      compactionLabel={null}
      elapsed={elapsed}
      measurement={measurement}
      onOpenModelPicker={vi.fn()}
      onOpenThinkingPicker={vi.fn()}
    />
  ) : (
    <CockpitGeneralSessionStatusRow
      snapshot={{ ...metrics, status: "running" }}
      elapsed={elapsed}
      measurement={measurement}
    />
  );
}

describe.each(["Session", "Indicators"] as const)("%s measurement placement", (kind) => {
  it("keeps exactly one complete measurement group after status, outside unchanged right metrics through transitions", () => {
    const { container, rerender } = render(surface(kind));
    expect(screen.queryByLabelText("Response delivery measurements")).toBeNull();
    const primary = container.querySelector(
      kind === "Session" ? ".pi-status-primary" : ".cockpit-general-session-status-primary",
    )!;
    const right = container.querySelector(
      kind === "Session" ? ".pi-status-metrics" : ".cockpit-general-session-status-metrics",
    )!;
    const originalRight = right.innerHTML;
    expect(Array.from(right.children).map((node) => node.textContent)).toEqual([
      "fixture/model",
      "Think: high",
      "42%",
      "⟳3",
      "$0.21",
      "Elapsed 5s",
    ]);
    for (const phase of [
      "waiting",
      "streaming",
      "tools",
      "retrying",
      "compacting",
      "idle",
    ] as const) {
      rerender(
        surface(kind, {
          measurement: measurementFixture({
            phase,
            retryAttempt: phase === "retrying" ? 3 : null,
            rateLimited: phase === "retrying",
          }),
          receivedAt: Date.now(),
        }),
      );
      const group = screen.getByLabelText("Response delivery measurements");
      expect(container.querySelectorAll(".pi-response-measurements")).toHaveLength(1);
      expect(group.parentElement).toBe(primary);
      expect(primary.firstElementChild?.className).toBe("pi-status-label");
      expect(primary.lastElementChild).toBe(group);
      expect(primary.nextElementSibling).toBe(right);
      expect(right.querySelector(".pi-response-measurements")).toBeNull();
      expect(right.innerHTML).toBe(originalRight);
      expect(group.textContent).toContain("Last 20 tok/s");
      if (phase === "streaming") expect(group.textContent).toContain("Live ~");
      if (phase === "tools") expect(group.textContent).toContain("Tools running");
      if (phase === "retrying") expect(group.textContent).toContain("Rate limited");
    }
    rerender(surface(kind, null));
    expect(screen.queryByLabelText("Response delivery measurements")).toBeNull();
    expect(right.innerHTML).toBe(originalRight);
  });
});

it("preserves Session compaction/model-wait precedence and interactive metric buttons", () => {
  const onOpenModelPicker = vi.fn();
  const onOpenSettings = vi.fn();
  const props = {
    ...metrics,
    status: "running",
    waitingForModel: true,
    compactionLabel: "Compacting fixture",
    elapsed,
    onOpenModelPicker,
    onOpenThinkingPicker: onOpenSettings,
  };
  const { rerender } = render(<PiHarnessStatusBar {...props} isCompacting={true} />);
  expect(screen.getByText("Compacting fixture")).toBeTruthy();
  rerender(<PiHarnessStatusBar {...props} isCompacting={false} />);
  expect(screen.getByText("Waiting for model…")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "fixture/model" }));
  fireEvent.click(screen.getByRole("button", { name: "Think: high" }));
  expect(onOpenModelPicker).toHaveBeenCalledOnce();
  expect(onOpenSettings).toHaveBeenCalledOnce();
});
